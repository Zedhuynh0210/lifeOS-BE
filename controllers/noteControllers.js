const fs = require('fs');
const path = require('path');
const Note = require('../models/Note');
const NoteFolder = require('../models/NoteFolder');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

// Create a new note
exports.createNote = async (req, res) => {
  try {
    const { title, content, folderId, tags, attachments, isPinned, isArchived } = req.body;

    // Validate title (required)
    if (!title || title.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Title is required.'
      });
    }

    // Validate folderId if provided
    if (folderId) {
      const folder = await NoteFolder.findOne({ _id: folderId, userId: req.user._id, status: { $ne: 'DELETED' } });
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
      tags: Array.isArray(tags) ? tags : [],
      attachments: Array.isArray(attachments) ? attachments : [],
      isPinned: isPinned !== undefined ? !!isPinned : false,
      isArchived: isArchived !== undefined ? !!isArchived : false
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
    const note = await Note.findOne({ _id: id, userId: req.user._id });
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

    // Filter by isArchived (default to false if not specified)
    if (req.query.isArchived !== undefined) {
      filter.isArchived = req.query.isArchived === 'true';
    } else {
      filter.isArchived = false;
    }

    // Filter by status
    if (req.query.status) {
      filter.status = req.query.status.toUpperCase();
    } else {
      filter.status = { $ne: 'DELETED' };
    }

    // Filter by tags (comma-separated or single)
    if (req.query.tags) {
      const tagsArray = req.query.tags.split(',').map(t => t.trim());
      filter.tags = { $in: tagsArray };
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

    const note = await Note.findOne({ _id: id, userId }).populate('folderId', 'name color');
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
    const { title, content, folderId, tags, isPinned, isArchived } = req.body;

    const note = await Note.findOne({ _id: id, userId: req.user._id });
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
        const folder = await NoteFolder.findOne({ _id: folderId, userId: req.user._id, status: { $ne: 'DELETED' } });
        if (!folder) {
          return res.status(404).json({
            success: false,
            message: 'NoteFolder not found or access denied.'
          });
        }
        note.folderId = folderId;
      }
    }

    if (content !== undefined) note.content = content;
    if (tags !== undefined) note.tags = Array.isArray(tags) ? tags : [];
    if (isPinned !== undefined) note.isPinned = !!isPinned;
    if (isArchived !== undefined) note.isArchived = !!isArchived;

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

// DELETE /notes/:id (Soft delete note, or permanent delete if permanent=true)
exports.deleteNote = async (req, res) => {
  try {
    const { id } = req.params;
    const { permanent } = req.query;

    const note = await Note.findOne({ _id: id, userId: req.user._id });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (permanent === 'true') {
      if (note.status !== 'DELETED') {
        return res.status(400).json({
          success: false,
          message: 'Note must be soft-deleted before permanent deletion.'
        });
      }

      // Clean up local attachments files if any
      for (const attachment of note.attachments) {
        if (attachment.fileUrl && attachment.fileUrl.startsWith('/uploads/')) {
          const filePath = path.join(__dirname, '../public', attachment.fileUrl);
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
            } catch (err) {
              console.error('Failed to delete attachment file:', err);
            }
          }
        }
      }

      await Note.deleteOne({ _id: id });
      await clearUserCache('notes', req.user._id);

      return res.status(200).json({
        success: true,
        message: 'Note permanently deleted successfully.'
      });
    }

    if (note.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Note is already soft-deleted. Use permanent delete endpoint to remove it permanently.'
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

// DELETE /notes/:id/permanent (Permanently delete a soft-deleted note)
exports.permanentDeleteNote = async (req, res) => {
  try {
    const { id } = req.params;

    const note = await Note.findOne({ _id: id, userId: req.user._id });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    if (note.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Note must be in soft-deleted status before it can be permanently deleted.'
      });
    }

    // Clean up local attachments files if any
    for (const attachment of note.attachments) {
      if (attachment.fileUrl && attachment.fileUrl.startsWith('/uploads/')) {
        const filePath = path.join(__dirname, '../public', attachment.fileUrl);
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch (err) {
            console.error('Failed to delete attachment file:', err);
          }
        }
      }
    }

    await Note.deleteOne({ _id: id });
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Note permanently deleted successfully.'
    });

  } catch (error) {
    console.error('Permanent delete note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while permanently deleting note.',
      error: error.message
    });
  }
};

// Restore a soft-deleted note
exports.restoreNote = async (req, res) => {
  try {
    const { id } = req.params;

    const note = await Note.findOne({ _id: id, userId: req.user._id });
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

    const note = await Note.findOne({ _id: id, userId: req.user._id });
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

// PATCH /notes/:id/archive (Archive or unarchive a note)
exports.archiveNote = async (req, res) => {
  try {
    const { id } = req.params;
    const { isArchived } = req.body;

    const note = await Note.findOne({ _id: id, userId: req.user._id });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found.'
      });
    }

    // If isArchived is specified in body, set it, otherwise toggle
    if (isArchived !== undefined) {
      note.isArchived = !!isArchived;
    } else {
      note.isArchived = !note.isArchived;
    }

    await note.save();
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: note.isArchived ? 'Note archived successfully.' : 'Note unarchived successfully.',
      data: note
    });

  } catch (error) {
    console.error('Archive note error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while archiving note.',
      error: error.message
    });
  }
};
