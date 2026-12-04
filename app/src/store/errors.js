'use strict';

// Thrown by the stores when Redis cannot be reached. The app turns it into
// a 503 answer instead of crashing.
class StoreDownError extends Error {
  constructor(cause) {
    super('Job store is unavailable');
    this.name = 'StoreDownError';
    this.cause = cause;
  }
}

module.exports = { StoreDownError };
