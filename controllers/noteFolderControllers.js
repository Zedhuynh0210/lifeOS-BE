const NoteFolder = require('../models/NoteFolder');
const Note = require('../models/Note');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

// Create a new note folder
exports.createNoteFolder = async (req, res) => {
  try {
    const { name, color } = req.body;

    // Validate name (required)
    if (!name || name.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Folder name is required.'
      });
    }

    // Check if folder name already exists for this user (among non-deleted folders)
    const existingFolder = await NoteFolder.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') }, // case-insensitive check
      status: { $nin: ['DELETED', 'PURGED'] }
    });

    if (existingFolder) {
      return res.status(400).json({
        success: false,
        message: 'A folder with this name already exists.'
      });
    }

    // Build folder data
    const folderData = {
      userId: req.user._id,
      name: name.trim(),
      color: color || '#9CA3AF'
    };

    const folder = new NoteFolder(folderData);
    await folder.save();
    await clearUserCache('note-folders', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'NoteFolder created successfully.',
      data: folder
    });

  } catch (error) {
    console.error('Create note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating note folder.',
      error: error.message
    });
  }
};

// GET /note-folders (Retrieve all note folders for the authenticated user)
exports.getNoteFolders = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('note-folders', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const filter = { userId };

    if (req.query.status) {
      const requestedStatus = req.query.status.toUpperCase();
      filter.status = requestedStatus === 'PURGED' ? '__NONE__' : requestedStatus;
    } else {
      filter.status = { $nin: ['DELETED', 'PURGED'] };
    }

    // Filter by exact creation date (YYYY-MM-DD) or startDate/endDate range (Vietnam timezone)
    if (req.query.date) {
      const startOfDay = parseVietnamDayStart(req.query.date);
      const endOfDay = parseVietnamDayEnd(req.query.date);
      if (isNaN(startOfDay.getTime()) || isNaN(endOfDay.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format. Use YYYY-MM-DD.'
        });
      }
      filter.createdAt = { $gte: startOfDay, $lte: endOfDay };
    } else if (req.query.startDate || req.query.endDate) {
      filter.createdAt = {};
      if (req.query.startDate) {
        const start = parseVietnamDayStart(req.query.startDate);
        if (isNaN(start.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid startDate format. Use YYYY-MM-DD.'
          });
        }
        filter.createdAt.$gte = start;
      }
      if (req.query.endDate) {
        const end = parseVietnamDayEnd(req.query.endDate);
        if (isNaN(end.getTime())) {
          return res.status(400).json({
            success: false,
            message: 'Invalid endDate format. Use YYYY-MM-DD.'
          });
        }
        filter.createdAt.$lte = end;
      }
    }

    const folders = await NoteFolder.find(filter).sort({ name: 1 });

    const responseData = {
      success: true,
      data: folders
    };
    await setCache(cacheKey, responseData, 120);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get note folders error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching note folders.',
      error: error.message
    });
  }
};

// GET /note-folders/:id (Retrieve a single note folder by ID)
exports.getNoteFolderById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;
    const cacheKey = `note-folders:${userId}:item:${id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const folder = await NoteFolder.findOne({ _id: id, userId, status: { $ne: 'PURGED' } });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    const responseData = {
      success: true,
      data: folder
    };
    await setCache(cacheKey, responseData, 120);

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get note folder by id error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching note folder.',
      error: error.message
    });
  }
};

// PUT /note-folders/:id (Update a note folder)
exports.updateNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, color } = req.body;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (folder.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted note folder.'
      });
    }

    // Validate and update name
    if (name !== undefined) {
      if (name.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Folder name cannot be empty.'
        });
      }

      // Check duplicate folder name (excluding current folder and non-deleted)
      const duplicate = await NoteFolder.findOne({
        _id: { $ne: id },
        userId: req.user._id,
        name: { $regex: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') },
        status: { $nin: ['DELETED', 'PURGED'] }
      });

      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: 'A folder with this name already exists.'
        });
      }

      folder.name = name.trim();
    }

    // Update color
    if (color !== undefined) {
      folder.color = color || '#9CA3AF';
    }

    await folder.save();
    await clearUserCache('note-folders', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'NoteFolder updated successfully.',
      data: folder
    });

  } catch (error) {
    console.error('Update note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating note folder.',
      error: error.message
    });
  }
};

// DELETE /note-folders/:id (Soft delete note folder)
exports.deleteNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (folder.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'NoteFolder is already soft-deleted.'
      });
    }

    // Check if folder still contains active (non-deleted) notes
    const activeNotesCount = await Note.countDocuments({
      folderId: id,
      userId: req.user._id,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    if (activeNotesCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete folder because it still contains active notes. Please move or delete them first.'
      });
    }

    folder.status = 'DELETED';
    folder.deletedAt = new Date();
    await folder.save();
    await clearUserCache('note-folders', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'NoteFolder soft deleted successfully.',
      data: folder
    });

  } catch (error) {
    console.error('Delete note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting note folder.',
      error: error.message
    });
  }
};

// Restore a soft-deleted note folder
exports.restoreNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (folder.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted note folders can be restored.'
      });
    }

    // Check for name conflict with an existing active folder
    const duplicate = await NoteFolder.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${escapeRegex(folder.name.trim())}$`, 'i') },
      status: { $nin: ['DELETED', 'PURGED'] },
      _id: { $ne: id }
    });
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: `A folder named "${folder.name}" already exists. Please rename or delete the existing folder before restoring.`
      });
    }

    folder.status = 'ACTIVE';
    folder.deletedAt = null;
    await folder.save();
    await clearUserCache('note-folders', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'NoteFolder restored successfully.',
      data: folder
    });

  } catch (error) {
    console.error('Restore note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring note folder.',
      error: error.message
    });
  }
};

// DELETE /note-folders/:id/purge (Hide soft-deleted folder permanently from user view while keeping DB record)
exports.purgeNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id, status: { $ne: 'PURGED' } });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (folder.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'NoteFolder must be soft-deleted before it can be purged.'
      });
    }

    const activeNotesCount = await Note.countDocuments({
      folderId: id,
      userId: req.user._id,
      status: { $nin: ['DELETED', 'PURGED'] }
    });
    if (activeNotesCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot purge folder because it still contains active notes. Please move or delete them first.'
      });
    }

    folder.status = 'PURGED';
    folder.purgedAt = new Date();
    await folder.save();
    await clearUserCache('note-folders', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'NoteFolder permanently removed from your view.'
    });

  } catch (error) {
    console.error('Purge note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while purging note folder.',
      error: error.message
    });
  }
};
