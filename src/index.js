import express from 'express';
import app from './api/server.js';

// Vercel detects the Express framework from this supported entry file.
// The application itself is defined in src/api/server.js.
void express;
export default app;
