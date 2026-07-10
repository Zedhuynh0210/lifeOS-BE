const Category = require('../models/Category');
const Expense = require('../models/Expense');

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

    // Check duplicate name for the same type
    const duplicate = await Category.findOne({
      userId: req.user._id,
      name: { $regex: new RegExp(`^${name.trim()}$`, 'i') },
      type: normalizedType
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
    const filter = { userId };

    if (req.query.type) {
      const typeUpper = req.query.type.toUpperCase();
      if (['INCOME', 'EXPENSE'].includes(typeUpper)) {
        filter.type = typeUpper;
      }
    }

    const categories = await Category.find(filter).sort({ name: 1 });

    return res.status(200).json({
      success: true,
      data: categories
    });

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

      // Check duplicates excluding this one
      const duplicate = await Category.findOne({
        _id: { $ne: id },
        userId: req.user._id,
        name: { $regex: new RegExp(`^${targetName}$`, 'i') },
        type: targetType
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

// DELETE /categories/:id (Delete a category)
exports.deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const category = await Category.findOne({ _id: id, userId: req.user._id });
    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.'
      });
    }

    // Check if category is referenced by any Expense
    const expenseCount = await Expense.countDocuments({ categoryId: id });
    if (expenseCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete category because it contains transaction records.'
      });
    }

    await Category.deleteOne({ _id: id });

    return res.status(200).json({
      success: true,
      message: 'Category deleted successfully.'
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
