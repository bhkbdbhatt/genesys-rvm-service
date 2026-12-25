const express = require('express');
const helmet = require('helmet');
const config = require('./config/env');
const { handleVoicemailDrop } = require('./controllers/voicemail.controller');
const logger = require('./utils/logger');

const app = express();
app.use(express.json());

// Security headers via Helmet
app.use(helmet());
app.use(helmet.contentSecurityPolicy({
  directives: {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'"],
    scriptSrc: ["'self'"],
    imgSrc: ["'self'"],
    connectSrc: ["'self'", 'https:'],
    frameAncestors: ["'self'"],
  }
}));

// Response sanitization middleware - strip sensitive fields from all JSON responses
app.use((req, res, next) => {
    const originalJson = res.json;
    res.json = (body) => {
        if (body && typeof body === 'object') {
            const sanitized = sanitizeResponseBody(body);
            return originalJson.call(res, sanitized);
        }
        return originalJson.call(res, body);
    };
    next();
});

function sanitizeResponseBody(obj) {
    const sensitiveKeys = ['passwordHash', 'password', 'token', 'resetToken', 'authToken', 'secret'];
    const sanitized = { ...obj };

    function walkAndSanitize(obj) {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) {
            return obj.map(walkAndSanitize);
        }
        const result = {};
        for (const [key, value] of Object.entries(obj)) {
            if (sensitiveKeys.includes(key.toLowerCase())) {
                result[key] = '[REDACTED]';
            } else if (typeof value === 'object' && value !== null) {
                result[key] = walkAndSanitize(value);
            } else {
                result[key] = value;
            }
        }
        return result;
    }

    return walkAndSanitize(sanitized);
}

// Rate limiter: 10 requests per 15 minutes per IP
const rateLimit = require('express-rate-limit');
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // limit each IP to 10 requests per windowMs
  message: { status: 'FAILED', reason: 'RATE_LIMITED', detail: 'Too many requests from this IP, please try again after 15 minutes' },
  standardHeaders: true, // Return rate limit info in `X-RateLimit-*` headers
  legacyHeaders: false, // Disable the X-RateLimit-Headers header
});

app.use('/api/v1/voicemail-drop', authLimiter);

// Bearer Token Middleware for Genesys Data Action Authentication
app.use((req, res, next) => {
    if (req.path === '/health') return next();

    const authHeader = req.headers.authorization;
    if (config.authToken && (!authHeader || authHeader !== `Bearer ${config.authToken}`)) {
        return res.status(401).json({ status: 'FAILED', reason: 'UNAUTHORIZED', detail: 'Invalid or missing Bearer token' });
    }
    next();
});

// Routes
app.post('/api/v1/voicemail-drop', handleVoicemailDrop);
app.get('/health', (req, res) => res.status(200).send('OK'));

app.listen(config.port, () => {
    logger.info(`Ringless Voicemail service operational on port ${config.port}`);
});

const { handleAvayaWebhook } = require('./controllers/avaya.controller');

// Avaya Specific Route Wrapper
app.post('/api/v1/avaya/voicemail-drop', handleAvayaWebhook);