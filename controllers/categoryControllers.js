const Category = require('../models/Category');
const Expense = require('../models/Expense');
const { getCache, setCache, clearUserCache, buildListKey } = require('../utils/cache');

// POST /categories (Create a new category)
exports.createCategory = async (req, res) => {
  try {
    const { name, icon, color, type } = req.body;

    // Validate name
    if (!name || name.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Category name is required.'
      });
    }

    // Validate type
    if (!type || !['INCOME', 'EXPENSE'].includes(type.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: 'Category type must be either INCOME or EXPENSE.'
      });
    }

    const normalizedType = type.toUpperCase();

    // Check duplicate name for the same type (among non-deleted categories)
    const duplicate = await Category.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${name.trim()}$`, 'i') },
      type: normalizedType,
      status: { $ne: 'DELETED' }
    });

    if (duplicate) {
      return res.status(400).json({
        success: false,
        message: `A category named "${name.trim()}" already exists for type ${normalizedType}.`
      });
    }

    const category = new Category({
      userId: req.user._id,
      name: name.trim(),
      icon: icon || '',
      color: color || '#9CA3AF',
      type: normalizedType
    });

    await category.save();
    await clearUserCache('categories', req.user._id);

    return res.status(201).json({
      success: true,
      message: 'Category created successfully.',
      data: category
    });

  } catch (error) {
    console.error('Create category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while creating category.',
      error: error.message
    });
  }
};

// GET /categories (Retrieve categories with optional type filter)
exports.getCategories = async (req, res) => {
  try {
    const userId = req.user._id;
    const cacheKey = buildListKey('categories', userId, req.query);
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const filter = { userId };

    if (req.query.type) {
      const typeUpper = req.query.type.toUpperCase();
      if (['INCOME', 'EXPENSE'].includes(typeUpper)) {
        filter.type = typeUpper;
      }
    }

    if (req.query.status) {
      filter.status = req.query.status.toUpperCase();
    } else {
      filter.status = { $ne: 'DELETED' };
    }

    const categories = await Category.find(filter).sort({ name: 1 });

    const responseData = {
      success: true,
      data: categories
    };
    await setCache(cacheKey, responseData, 300); // Cache for 5 mins

    return res.status(200).json(responseData);

  } catch (error) {
    console.error('Get categories error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching categories.',
      error: error.message
    });
  }
};

// GET /categories/:id (Retrieve a single category)
exports.getCategoryById = async (req, res) => {
  try {
    const { id } = req.params;
    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    return res.status(200).json({
      success: true,
      data: category
    });

  } catch (error) {
    console.error('Get category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while fetching category.',
      error: error.message
    });
  }
};

// PUT /categories/:id (Update a category)
exports.updateCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, icon, color, type } = req.body;

    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    if (category.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update a soft-deleted category.'
      });
    }

    const oldName = category.name;
    const oldType = category.type;

    // Validate type if modified
    let targetType = category.type;
    if (type !== undefined) {
      const typeUpper = type.toUpperCase();
      if (!['INCOME', 'EXPENSE'].includes(typeUpper)) {
        return res.status(400).json({
          success: false,
          message: 'Category type must be either INCOME or EXPENSE.'
        });
      }
      targetType = typeUpper;
    }

    // Validate name and duplicate check if modified
    let targetName = category.name;
    if (name !== undefined) {
      if (name.trim() === '') {
        return res.status(400).json({
          success: false,
          message: 'Category name cannot be empty.'
        });
      }
      targetName = name.trim();

      // Check duplicates excluding this one (only among non-deleted categories)
      const duplicate = await Category.findOne({
        _id: { $ne: id },
        userId: req.user._id,
        name: { $regex: new RegExp(`^${targetName}$`, 'i') },
        type: targetType,
        status: { $ne: 'DELETED' }
      });

      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `A category named "${targetName}" already exists for type ${targetType}.`
        });
      }
    }

    // Perform updates
    if (name !== undefined) category.name = targetName;
    if (type !== undefined) category.type = targetType;
    if (icon !== undefined) category.icon = icon;
    if (color !== undefined) category.color = color;

    await category.save();
    await clearUserCache('categories', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Category updated successfully.',
      data: category
    });

  } catch (error) {
    console.error('Update category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while updating category.',
      error: error.message
    });
  }
};

// DELETE /categories/:id (Soft delete category, or permanent delete if permanent=true)
exports.deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { permanent } = req.query;

    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    if (permanent === 'true') {
      if (category.status !== 'DELETED') {
        return res.status(400).json({
          success: false,
          message: 'Category must be soft-deleted before permanent deletion.'
        });
      }

      // Check if category is referenced by any active Expense
      const expenseCount = await Expense.countDocuments({ categoryId: id, status: { $ne: 'DELETED' } });
      if (expenseCount > 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot permanently delete category because it is still referenced by active transaction records.'
        });
      }

      await Category.deleteOne({ _id: id });
      await clearUserCache('categories', req.user._id);

      return res.status(200).json({
        success: true,
        message: 'Category permanently deleted successfully.'
      });
    }

    if (category.status === 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Category is already soft-deleted. Use permanent delete endpoint to remove it permanently.'
      });
    }

    // Check if category is referenced by any active Expense
    const expenseCount = await Expense.countDocuments({ categoryId: id, status: { $ne: 'DELETED' } });
    if (expenseCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete category because it contains active transaction records.'
      });
    }

    category.status = 'DELETED';
    category.deletedAt = new Date();
    await category.save();
    await clearUserCache('categories', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Category soft deleted successfully.',
      data: category
    });

  } catch (error) {
    console.error('Delete category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while deleting category.',
      error: error.message
    });
  }
};

// DELETE /categories/:id/permanent (Permanently delete a soft-deleted category)
// Restore a soft-deleted category
exports.restoreCategory = async (req, res) => {
  try {
    const { id } = req.params;

    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    if (category.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Only soft-deleted categories can be restored.'
      });
    }

    // Check for name conflict with an existing active category
    const duplicate = await Category.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${category.name.trim()}$`, 'i') },
      type: category.type,
      status: { $ne: 'DELETED' },
      _id: { $ne: id }
    });
    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: `A category named "${category.name}" already exists for type ${category.type}. Please rename before restoring.`
      });
    }

    category.status = 'ACTIVE';
    category.deletedAt = null;
    await category.save();
    await clearUserCache('categories', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Category restored successfully.',
      data: category
    });

  } catch (error) {
    console.error('Restore category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while restoring category.',
      error: error.message
    });
  }
};

exports.permanentDeleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    if (category.status !== 'DELETED') {
      return res.status(400).json({
        success: false,
        message: 'Category must be in soft-deleted status before it can be permanently deleted.'
      });
    }

    // Check if category is referenced by any active Expense
    const expenseCount = await Expense.countDocuments({ categoryId: id, status: { $ne: 'DELETED' } });
    if (expenseCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot permanently delete category because it is still referenced by active transaction records.'
      });
    }

    await Category.deleteOne({ _id: id });
    await clearUserCache('categories', req.user._id);

    return res.status(200).json({
      success: true,
      message: 'Category permanently deleted successfully.'
    });

  } catch (error) {
    console.error('Permanent delete category error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error while permanently deleting category.',
      error: error.message
    });
  }
};
