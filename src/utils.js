'use strict';

/**
 * Returns a debounced wrapper around fn that delays invocation by ms milliseconds.
 * Each call within the delay window resets the timer.
 *
 * @param {Function} fn   The function to debounce.
 * @param {number}   ms   Delay in milliseconds.
 * @returns {Function}
 */
function debounce(fn, ms) {
  let timer = null;
  return function debounced(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

module.exports = { debounce };
