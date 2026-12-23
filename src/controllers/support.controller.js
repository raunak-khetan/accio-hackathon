import { getOpsDelays } from '../services/delay.service.js';
import { askSupport } from '../services/support.service.js';

export async function getDelays(_request, response) {
  const result = await getOpsDelays();
  response.status(200).json(result);
}

export async function ask(request, response) {
  const result = await askSupport({
    user: request.user,
    question: request.body.question,
    orderId: request.body.order_id,
  });

  response.status(200).json(result);
}
