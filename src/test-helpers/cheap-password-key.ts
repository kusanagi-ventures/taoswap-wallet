/**
 * Derives a password's key in one iteration, not six hundred thousand, in the tests that import it: they make a wallet each,
 * and what they check is not the key. crypto-security.test.ts holds the count.
 */
const deriveKey = crypto.subtle.deriveKey.bind(crypto.subtle);
crypto.subtle.deriveKey = (algorithm: AlgorithmIdentifier | Pbkdf2Params, ...rest) =>
    deriveKey({ ...(algorithm as Pbkdf2Params), iterations: 1 }, ...rest);
