const NoteFolder = require('../models/NoteFolder');
const Note = require('../models/Note');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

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
      name: { $regex: new RegExp(`^${name.trim()}$`, 'i') }, // case-insensitive check
      status: { $ne: 'DELETED' }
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
      filter.status = req.query.status.toUpperCase();
    } else {
      filter.status = { $ne: 'DELETED' };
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

    const folder = await NoteFolder.findOne({ _id: id, userId });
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

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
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
        name: { $regex: new RegExp(`^${name.trim()}$`, 'i') },
        status: { $ne: 'DELETED' }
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

// DELETE /note-folders/:id (Soft delete note folder, or permanent delete if permanent=true)
exports.deleteNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;
    const { permanent } = req.query;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (permanent === 'true') {
      if (folder.status !== 'DELETED') {
        return res.status(400).json({
          success: false,
          message: 'NoteFolder must be soft-deleted before permanent deletion.'
        });
      }

      // Safely set folderId to null for all notes that are in this folder
      await Note.updateMany({ folderId: id, userId: req.user._id }, { folderId: null });
      await NoteFolder.deleteOne({ _id: id });
      await clearUserCache('note-folders', req.user._id);
      await clearUserCache('notes', req.user._id);

      return res.status(200).json({
        success: true,
        message: 'NoteFolder permanently deleted successfully and associated notes uncategorized.'
      });
    }

    if (folder.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'NoteFolder is already soft-deleted. Use permanent delete endpoint to remove it permanently.'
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

// DELETE /note-folders/:id/permanent (Permanently delete a soft-deleted note folder)
// Restore a soft-deleted note folder
exports.restoreNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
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

exports.permanentDeleteNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    if (folder.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'NoteFolder must be in soft-deleted status before it can be permanently deleted.'
      });
    }

    // Safely set folderId to null for all notes that are in this folder
    await Note.updateMany({ folderId: id, userId: req.user._id }, { folderId: null });
    await NoteFolder.deleteOne({ _id: id });
    await clearUserCache('note-folders', req.user._id);
    await clearUserCache('notes', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'NoteFolder permanently deleted successfully and associated notes uncategorized.'
    });

  } catch (error) {
    console.error('Permanent delete note folder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while permanently deleting note folder.',
      error: error.message
    });
  }
};
