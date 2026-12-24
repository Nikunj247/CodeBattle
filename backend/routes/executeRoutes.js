import express from 'express';
import { executeCode } from '../controllers/executeController.js';

const router = express.Router();
// Authentication precedes the account limiter at the /api/execute mount.
router.post('/', executeCode);
export default router;
