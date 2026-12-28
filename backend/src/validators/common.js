'use strict';
const { z } = require('zod');
const mongoose = require('mongoose');
const { gstinProblem, normalizeGstin } = require('../utils/gstin');
const { isRealDate } = require('../utils/dates');

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');
const idParams = z.object({ id: objectId });

const email = z.string().trim().toLowerCase().pipe(z.email('Invalid email address')).pipe(z.string().max(200));

// 8+ chars with at least one letter and one digit.
const password = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

const gstin = z.string().trim().transform((v) => normalizeGstin(v))
  .superRefine((v, ctx) => {
    const problem = v === '' ? null : gstinProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

const dateOnly = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Expected date as YYYY-MM-DD', abort: true })
  .refine(isRealDate, 'This date does not exist');

/** Integer paise amount. */
const paise = z.number().int('Amount must be in integer paise').min(-1e13).max(1e13);

const page = z.coerce.number().int().min(1).max(10000).default(1);
const limit = (def = 20, max = 100) => z.coerce.number().int().min(1).max(max).default(def);

const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

module.exports = { z, objectId, idParams, email, password, gstin, dateOnly, paise, page, limit, boolQuery };
