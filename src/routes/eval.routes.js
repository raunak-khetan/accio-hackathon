import { Router } from 'express';
import { config } from '../config/index.js';
import * as evalController from '../controllers/eval.controller.js';
import { validate } from '../middleware/validate.js';
import { AppError } from '../utils/AppError.js';
import { createActorsSchema } from '../validators/eval.validator.js';

export const evalRouter = Router();

evalRouter.use((_request, _response, next) => {
  if (!config.enableEval) {
    next(
      new AppError({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Route not found',
      }),
    );
    return;
  }

  next();
});

evalRouter.post('/actors', validate(createActorsSchema), evalController.createActors);
