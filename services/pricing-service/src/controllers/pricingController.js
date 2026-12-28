import { asyncHandler } from '@booking-sport/shared';
import { calculateBatchPrices, calculatePrice } from '../services/pricingService.js';

export function createPricingController() {
  return {
    calculate: asyncHandler(async (req, res) => {
      const result = calculatePrice(req.body);
      res.status(200).json({ data: result });
    }),

    calculateBatch: asyncHandler(async (req, res) => {
      const results = calculateBatchPrices(req.body.items);
      res.status(200).json({ data: { results } });
    }),
  };
}

