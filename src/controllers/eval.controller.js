import { createEvalActors } from '../services/eval.service.js';

export async function createActors(request, response) {
  const result = await createEvalActors(request.body);
  response.status(201).json(result);
}
