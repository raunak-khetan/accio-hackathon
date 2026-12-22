import { Router } from 'express';
import * as paymentController from '../controllers/payment.controller.js';

export const paymentRouter = Router();

paymentRouter.post('/webhook', paymentController.webhook);
