const fs = require('fs');
const path = require('path');
const Note = require('../models/Note');
const NoteFolder = require('../models/NoteFolder');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const parseVietnamDayStart = (input) => {
  if (typeof input === 'string' && DATE_ONLY_REGEX.test(input.trim())) {
    return new Date(`${input.trim()}T00:00:00.000+07:00`);
  }
  return new Date(input);
};

const parseVietnamDayEnd = (input) => {
  if (typeof input === 'string' && DATE_ONLY_REGEX.test(input.trim())) {
    return new Date(`${input.trim()}T23:59:59.999+07:00`);
  }
  return new Date(input);
};

// Create a new note
exports.createNote = async (req, res) => {
  try {
    const { title, content, folderId, date, tags, attachments, isPinned } = req.body;

    // Validate title (required)
    if (!title || title.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Title is required.'
      });
    }

    // Validate date if provided
    let parsedDate = new Date();
    if (date !== undefined && date !== null && date !== '') {
      const candidate = parseVietnamDayStart(date);
      if (isNaN(candidate.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format.'
        });
      }
      parsedDate = candidate;
    }

    // Validate folderId if provided
    if (folderId) {
      const folder = await NoteFolder.findOne({ _id: folderId, userId: req.user._id, status: { $nin: ['DELETED', 'PURGED'] } });
      if (!folder) {
        return res.status(404).json({
          success: false,
          message: 'NoteFolder not found or access denied.'
        });
      }
    }

    // Build note data
    const noteData = {
      userId: req.user._id,
      title: title.trim(),
      content: content || '',
      folderId: folderId || null,
      date: parsedDate,
      tags: Array.isArray(tags) ? tags : [],
      attachments: Array.isArray(attachments) ? attachments : [],
      isPinned: isPinned !== undefined ? !!isPinned : false
    };

    const note = new Note(noteData);
    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'Note created successfully.',
      data: note
    });

  } catch (error) {
    console.error('Create note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating note.',
      error: error.message
    });
  }
};

// Upload an attachment to an existing note
exports.uploadNoteAttachment = async (req, res) => {
  try {
    const { id } = req.params;

    // Check if file was uploaded
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded.'
      });
    }

    // Find note and ensure ownership
    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      // Clean up uploaded file
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    // Process file upload (Cloudinary or fallback to local path)
    let fileUrl = '';
    if (isCloudinaryConfigured) {
      try {
        const uploadResult = await cloudinary.uploader.upload(req.file.path, {
          folder: 'lifeos/notes',
          resource_type: 'auto'
        });
        fileUrl = uploadResult.secure_url;
        // Delete temporary local file
        if (fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
      } catch (uploadError) {
        console.error('Cloudinary attachment upload error, falling back to local:', uploadError);
        fileUrl = `/uploads/attachments/${req.file.filename}`;
      }
    } else {
      fileUrl = `/uploads/attachments/${req.file.filename}`;
    }

    // Create attachment object
    const newAttachment = {
      fileName: req.file.originalname,
      fileUrl: fileUrl,
      fileType: req.file.mimetype
    };

    // Push and save
    note.attachments.push(newAttachment);
    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Attachment uploaded and added successfully.',
      data: note
    });

  } catch (error) {
    console.error('Upload note attachment error:', error);
    // Clean up temporary local file if error occurred before saving
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    return res.status(500).json({
      success: false,
      message: 'Server error while uploading attachment.',
      error: error.message
    });
  }
};

// GET /notes (Retrieve all notes with pagination, sorting, search and filtering)
exports.getNotes = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('notes', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const filter = { userId };

    // Filter by folderId
    if (req.query.folderId !== undefined) {
      filter.folderId = req.query.folderId === 'null' || req.query.folderId === '' ? null : req.query.folderId;
    }

    // Filter by isPinned
    if (req.query.isPinned !== undefined) {
      filter.isPinned = req.query.isPinned === 'true';
    }

    // Filter by status
    if (req.query.status) {
      const requestedStatus = req.query.status.toUpperCase();
      filter.status = requestedStatus === 'PURGED' ? '__NONE__' : requestedStatus;
    } else {
      filter.status = { $nin: ['DELETED', 'PURGED'] };
    }

    // Filter by tags (comma-separated or single)
    if (req.query.tags) {
      const tagsArray = req.query.tags.split(',').map(t => t.trim());
      filter.tags = { $in: tagsArray };
    }

    // Filter by date (YYYY-MM-DD) or startDate/endDate range
    if (req.query.date) {
      const startOfDay = parseVietnamDayStart(req.query.date);
      const endOfDay = parseVietnamDayEnd(req.query.date);
      if (isNaN(startOfDay.getTime()) || isNaN(endOfDay.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format. Use YYYY-MM-DD.'
        });
      }
      filter.date = { $gte: startOfDay, $lte: endOfDay };
    } else if (req.query.startDate || req.query.endDate) {
      filter.date = {};
      if (req.query.startDate) {
        const start = parseVietnamDayStart(req.query.startDate);
        if (isNaN(start.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid startDate format. Use YYYY-MM-DD.'
          });
        }
        filter.date.$gte = start;
      }
      if (req.query.endDate) {
        const end = parseVietnamDayEnd(req.query.endDate);
        if (isNaN(end.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid endDate format. Use YYYY-MM-DD.'
          });
        }
        filter.date.$lte = end;
      }
    }

    // Search by title or content
    if (req.query.search) {
      const searchRegex = new RegExp(req.query.search, 'i');
      filter.$or = [
        { title: searchRegex },
        { content: searchRegex }
      ];
    }

    const total = await Note.countDocuments(filter);
    
    // Sort: Pinned first, then newest/updated first
    const notes = await Note.find(filter)
      .sort({ isPinned: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('folderId', 'name color');

    const responseData = {
      success: true,
      data: notes,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get notes error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching notes.',
      error: error.message
    });
  }
};

// GET /notes/:id (Retrieve a single note by ID)
exports.getNoteById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `notes:${userId}:item:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const note = await Note.findOne({ _id: id, userId, status: { $ne: 'PURGED' } }).populate('folderId', 'name color');
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    const responseData = {
      success: true,
      data: note
    };
    await setCache(cacheKey, responseData, 60);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get note by id error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching note.',
      error: error.message
    });
  }
};

// PUT /notes/:id (Update a note)
exports.updateNote = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, content, folderId, date, tags, isPinned } = req.body;

    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (note.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted note.'
      });
    }

    // Validate title if updated
    if (title !== undefined) {
      if (title.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Title cannot be empty.'
        });
      }
      note.title = title.trim();
    }

    // Validate folderId if updated
    if (folderId !== undefined) {
      if (folderId === null || folderId === '' || folderId === 'null') {
        note.folderId = null;
      } else {
        const folder = await NoteFolder.findOne({ _id: folderId, userId: req.user._id, status: { $nin: ['DELETED', 'PURGED'] } });
        if (!folder) {
          return res.status(404).json({
            success: false,
            message: 'NoteFolder not found or access denied.'
          });
        }
        note.folderId = folderId;
      }
    }

    if (date !== undefined) {
      if (date === null || date === '') {
        note.date = null;
      } else {
        const candidate = parseVietnamDayStart(date);
        if (isNaN(candidate.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid date format.'
          });
        }
        note.date = candidate;
      }
    }

    if (content !== undefined) note.content = content;
    if (tags !== undefined) note.tags = Array.isArray(tags) ? tags : [];
    if (isPinned !== undefined) note.isPinned = !!isPinned;

    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Note updated successfully.',
      data: note
    });

  } catch (error) {
    console.error('Update note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating note.',
      error: error.message
    });
  }
};

// DELETE /notes/:id (Soft delete note)
exports.deleteNote = async (req, res) => {
  try {
    const { id } = req.params;

    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (note.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Note is already soft-deleted.'
      });
    }

    note.status = 'DELETED';
    note.deletedAt = new Date();
    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Note soft deleted successfully.',
      data: note
    });

  } catch (error) {
    console.error('Delete note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting note.',
      error: error.message
    });
  }
};

// Restore a soft-deleted note
exports.restoreNote = async (req, res) => {
  try {
    const { id } = req.params;

    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (note.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted notes can be restored.'
      });
    }

    note.status = 'ACTIVE';
    note.deletedAt = null;
    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Note restored successfully.',
      data: note
    });

  } catch (error) {
    console.error('Restore note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring note.',
      error: error.message
    });
  }
};

// PATCH /notes/:id/pin (Pin or unpin a note)
exports.pinNote = async (req, res) => {
  try {
    const { id } = req.params;
    const { isPinned } = req.body;

    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    // If isPinned is specified in body, set it, otherwise toggle
    if (isPinned !== undefined) {
      note.isPinned = !!isPinned;
    } else {
      note.isPinned = !note.isPinned;
    }

    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: note.isPinned ? 'Note pinned successfully.' : 'Note unpinned successfully.',
      data: note
    });

  } catch (error) {
    console.error('Pin note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while pinning note.',
      error: error.message
    });
  }
};

// PATCH /notes/move-folder (Move specific notes or all notes from one folder to another)
exports.moveNotesToFolder = async (req, res) => {
  try {
    const userId = req.user._id;
    const { noteIds, sourceFolderId, targetFolderId } = req.body;

    if (targetFolderId === undefined) {
      return res.status(400).json({
        success: false,
        message: 'targetFolderId is required (provide a folder ID or null to unassign from folder).'
      });
    }

    const hasNoteIds = Array.isArray(noteIds) && noteIds.length > 0;
    const hasSourceFolder = sourceFolderId !== undefined;

    if (!hasNoteIds && !hasSourceFolder) {
      return res.status(400).json({
        success: false,
        message: 'Either noteIds (non-empty array) or sourceFolderId must be provided.'
      });
    }

    const normalizedTargetId =
      targetFolderId === null || targetFolderId === '' || targetFolderId === 'null'
        ? null
        : targetFolderId;

    const normalizedSourceId =
      hasSourceFolder
        ? (sourceFolderId === null || sourceFolderId === '' || sourceFolderId === 'null'
            ? null
            : sourceFolderId)
        : undefined;

    if (hasSourceFolder && !hasNoteIds && String(normalizedSourceId) === String(normalizedTargetId)) {
      return res.status(400).json({
        success: false,
        message: 'Source folder and target folder cannot be the same.'
      });
    }

    // Validate source folder if non-null
    if (normalizedSourceId) {
      const sourceFolder = await NoteFolder.findOne({
        _id: normalizedSourceId,
        userId,
        status: { $nin: ['DELETED', 'PURGED'] }
      });
      if (!sourceFolder) {
        return res.status(404).json({
          success: false,
          message: 'Source NoteFolder not found or access denied.'
        });
      }
    }

    // Validate target folder if non-null
    let targetFolder = null;
    if (normalizedTargetId) {
      targetFolder = await NoteFolder.findOne({
        _id: normalizedTargetId,
        userId,
        status: { $nin: ['DELETED', 'PURGED'] }
      });
      if (!targetFolder) {
        return res.status(404).json({
          success: false,
          message: 'Target NoteFolder not found or access denied.'
        });
      }
    }

    const filter = {
      userId,
      status: { $nin: ['DELETED', 'PURGED'] }
    };

    if (hasNoteIds) {
      filter._id = { $in: noteIds };
    }
    if (hasSourceFolder) {
      filter.folderId = normalizedSourceId;
    }

    const result = await Note.updateMany(filter, {
      $set: { folderId: normalizedTargetId }
    });

    await clearUserCache('notes', userId);
    await clearUserCache('note-folders', userId);

    const matchedCount = result.matchedCount ?? result.n ?? 0;
    const modifiedCount = result.modifiedCount ?? result.nModified ?? 0;

    return res.status(200).json({
      success: true,
      message: `Moved ${modifiedCount} note(s) successfully.`,
      data: {
        matchedCount,
        modifiedCount,
        targetFolderId: normalizedTargetId,
        targetFolder: targetFolder
          ? { _id: targetFolder._id, name: targetFolder.name, color: targetFolder.color }
          : null
      }
    });

  } catch (error) {
    console.error('Move notes to folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while moving notes to folder.',
      error: error.message
    });
  }
};

// DELETE /notes/:id/purge (Hide soft-deleted note permanently from user view while keeping DB record)
exports.purgeNote = async (req, res) => {
  try {
    const { id } = req.params;

    const note = await Note.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (note.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Note must be soft-deleted before it can be purged.'
      });
    }

    note.status = 'PURGED';
    note.purgedAt = new Date();
    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Note permanently removed from your view.'
    });

  } catch (error) {
    console.error('Purge note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while purging note.',
      error: error.message
    });
  }
};
