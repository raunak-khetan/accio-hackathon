import { Router } from 'express';
import { authRouter } from './auth.routes.js';
import { evalRouter } from './eval.routes.js';
import { orderRouter } from './order.routes.js';
import { paymentRouter } from './payment.routes.js';
import { riderRouter } from './rider.routes.js';

export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/eval', evalRouter);
apiRouter.use('/orders', orderRouter);
apiRouter.use('/payments', paymentRouter);
apiRouter.use('/riders', riderRouter);
