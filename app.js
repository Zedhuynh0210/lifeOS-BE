if (!process.env.TZ) {
  process.env.TZ = 'Asia/Ho_Chi_Minh';
}
require('dotenv').config();
var createError = require('http-errors');
var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');
var mongoose = require('mongoose');
var cors = require('cors');
var swaggerUi = require('swagger-ui-express');
var swaggerJsdoc = require('swagger-jsdoc');
const { initRedis } = require('./utils/cache');
const scheduler = require('./utils/scheduler');

if (process.env.NODE_ENV !== 'test') {
  // Initialize Redis cache (non-blocking, fails gracefully if unavailable)
  initRedis();

  // Database connection
  const dbUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/lifeos';

  mongoose.connect(dbUri)
    .then(() => {
      console.log('Connected to MongoDB successfully!');
      // Start background task scheduler
      scheduler.startScheduler();
    })
    .catch(err => console.error('MongoDB connection error:', err));
}

var indexRouter = require('./routes/index');
var usersRouter = require('./routes/users');
var tasksRouter = require('./routes/tasks');
var notificationsRouter = require('./routes/notifications');
var habitsRouter = require('./routes/habits');
var habitLogsRouter = require('./routes/habitLogs');
var notesRouter = require('./routes/notes');
var noteFoldersRouter = require('./routes/noteFolders');
var categoriesRouter = require('./routes/categories');
var expensesRouter = require('./routes/expenses');
var calendarRouter = require('./routes/calendar');
var friendsRouter = require('./routes/friends');
var chatRouter = require('./routes/chat');
var callsRouter = require('./routes/calls');
var paymentsRouter = require('./routes/payments');
var meetingsRouter = require('./routes/meetings');

var app = express();

// Swagger configuration
const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'LifeOS API Documentation',
      version: '1.0.0',
      description: 'API documentation for the LifeOS application, including User Registration and Login.',
    },
    servers: [
      {
        url: process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`,
        description: 'Current Environment Server',
      },
      {
        url: 'https://lifeos-be-mmx9.onrender.com',
        description: 'Production Server (Render)',
      },
      {
        url: `http://localhost:${process.env.PORT || 3000}`,
        description: 'Local Development Server',
      },
    ],
  },
  apis: ['./routes/*.js'],
};

const defaultAllowedOrigins = [
  'https://lifeos-personaldashboard.vercel.app',
  'https://lifeos-be-mmx9.onrender.com',
  'http://localhost:3000',
  'http://localhost:5000',
  'http://localhost:5173',
  'http://localhost:5174'
];

const envAllowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = new Set([...defaultAllowedOrigins, ...envAllowedOrigins]);

const corsOptions = {
  origin(origin, callback) {
    // Allow requests without Origin header (Postman, curl, health checks, server-to-server)
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.replace(/\/+$/, '');
    if (allowedOrigins.has(normalizedOrigin)) {
      return callback(null, true);
    }

    const corsError = new Error(`CORS policy does not allow access from origin: ${origin}`);
    corsError.status = 403;
    return callback(corsError);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204
};

app.set('corsOptions', corsOptions);
app.use(logger('dev'));
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false, limit: '10mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Health check endpoint for Render & CI/CD
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// Mount API routes first
app.use('/users', usersRouter);
app.use('/tasks', tasksRouter);
app.use('/notifications', notificationsRouter);
app.use('/habits', habitsRouter);
app.use('/habit-logs', habitLogsRouter);
app.use('/notes', notesRouter);
app.use('/note-folders', noteFoldersRouter);
app.use('/categories', categoriesRouter);
app.use('/expenses', expensesRouter);
app.use('/calendar', calendarRouter);
app.use('/friends', friendsRouter);
app.use('/chat', chatRouter);
app.use('/calls', callsRouter);
app.use('/payments', paymentsRouter);
app.use('/meetings', meetingsRouter);

// Disable caching for Swagger UI assets to prevent 304 browser cache issues
app.use((req, res, next) => {
  if (req.url === '/' || req.url.includes('swagger') || req.url.includes('init')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// Swagger UI configuration (mount at root '/' AFTER api routes)
const swaggerSpec = swaggerJsdoc(swaggerOptions);
const swaggerUiOptions = {
  swaggerOptions: {
    deepLinking: false
  },
  customCss: `
    .swagger-ui pre,
    .swagger-ui code,
    .swagger-ui pre *,
    .swagger-ui code *,
    .swagger-ui .json-string,
    .swagger-ui .microlight,
    .swagger-ui .highlight-code,
    .swagger-ui .highlight-code * {
      white-space: pre-wrap !important;
      word-wrap: break-word !important;
      word-break: break-all !important;
      overflow-wrap: break-word !important;
    }
    .swagger-ui pre {
      padding-bottom: 45px !important;
    }
    .swagger-ui .copy-to-clipboard,
    .swagger-ui .download-contents {
      top: auto !important;
      bottom: 10px !important;
    }
    .swagger-ui .info .oas-badge,
    .swagger-ui .info .version {
      display: inline-block !important;
      background: transparent !important;
      background-color: transparent !important;
      border: none !important;
      box-shadow: none !important;
      color: #ffffff !important;
      padding: 0 !important;
      font-size: 14px !important;
      font-weight: 600 !important;
      margin: 0 0 0 4px !important;
      height: auto !important;
      width: auto !important;
      min-width: 0 !important;
      text-align: left !important;
    }
  `
};
app.use('/', swaggerUi.serve, swaggerUi.setup(swaggerSpec, swaggerUiOptions));

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(function (err, req, res, next) {
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    message: err.message || 'Internal Server Error',
    ...(req.app.get('env') === 'development' ? { error: err } : {})
  });
});

module.exports = app;
