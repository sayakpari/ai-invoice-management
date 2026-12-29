'use strict';
/**
 * Demo accounts (created by scripts/seedDemo.js) are recognised by their email domain. The accountant's password is
 * published on the sign-in page, so these accounts are shared by strangers: see middleware/demo.js and aiLimitService.js.
 */
const DEMO_DOMAIN = '@demo.invalid'; // .invalid is reserved: these addresses can never receive email

const isDemoEmail = (email) => typeof email === 'string' && email.trim().toLowerCase().endsWith(DEMO_DOMAIN);

module.exports = { DEMO_DOMAIN, isDemoEmail };
