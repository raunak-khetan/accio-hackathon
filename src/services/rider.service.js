import { findPendingOffersByRider } from '../models/offer.model.js';
import { AppError } from '../utils/AppError.js';

function assertRiderAccess(riderId, actor) {
  if (actor.role !== 'admin' && actor.id !== riderId) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You do not have access to this rider',
    });
  }
}

export async function listRiderOffers({ riderId, actor }) {
  assertRiderAccess(riderId, actor);
  const offers = await findPendingOffersByRider(riderId);
  return { offers };
}

export async function acceptRiderOffer({ riderId, actor }) {
  assertRiderAccess(riderId, actor);
  throw new AppError({
    statusCode: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Offer acceptance is not implemented yet',
  });
}
