import { streamOrderTracking } from '../services/tracking.service.js';

export async function track(request, response) {
  await streamOrderTracking({
    orderId: request.params.id,
    actor: request.user,
    request,
    response,
  });
}
