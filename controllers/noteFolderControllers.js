const NoteFolder = require('../models/NoteFolder');
const Note = require('../models/Note');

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

    // Check if folder name already exists for this user
    const existingFolder = await NoteFolder.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${name.trim()}$`, 'i') } // case-insensitive check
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
    const folders = await NoteFolder.find({ userId }).sort({ name: 1 });

    return res.status(200).json({
      success: true,
      data: folders
    });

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
    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    return res.status(200).json({
      success: true,
      data: folder
    });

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

    // Validate and update name
    if (name !== undefined) {
      if (name.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Folder name cannot be empty.'
        });
      }

      // Check duplicate folder name (excluding current folder)
      const duplicate = await NoteFolder.findOne({
        _id: { $ne: id },
        userId: req.user._id,
        name: { $regex: new RegExp(`^${name.trim()}$`, 'i') }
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

// DELETE /note-folders/:id (Delete a note folder and set associated notes folderId to null)
exports.deleteNoteFolder = async (req, res) => {
  try {
    const { id } = req.params;

    const folder = await NoteFolder.findOne({ _id: id, userId: req.user._id });
    if (!folder) {
      return res.status(404).json({
        success: false,
        message: 'NoteFolder not found.'
      });
    }

    // Safely set folderId to null for all notes that are in this folder
    await Note.updateMany({ folderId: id, userId: req.user._id }, { folderId: null });

    // Delete folder
    await NoteFolder.deleteOne({ _id: id });

    return res.status(200).json({
      success: true,
      message: 'NoteFolder deleted successfully and associated notes uncategorized.'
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
