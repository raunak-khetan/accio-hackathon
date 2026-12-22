import { saveLocation } from '../services/location.service.js';
import {
  acceptRiderOffer,
  listRiderOffers,
} from '../services/rider.service.js';

export async function getOffers(request, response) {
  const result = await listRiderOffers({
    riderId: request.params.id,
    actor: request.user,
  });

  response.status(200).json(result);
}

export async function acceptOffer(request, response) {
  await acceptRiderOffer({
    riderId: request.params.id,
    offerId: request.params.offerId,
    actor: request.user,
  });
}

export async function updateLocation(request, response) {
  const { lat, lng } = request.body;
  await saveLocation(request.params.id, lat, lng);
  response.status(200).json({ ok: true });
}
