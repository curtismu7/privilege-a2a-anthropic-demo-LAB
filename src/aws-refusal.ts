/**
 * The deliberately invalid credential the "refused call" demo sends. It is not a secret: it is a fixed string that no
 * gateway or runtime will ever accept, so the run shows a real refusal. The local stand-in rejects it too.
 */
export const REFUSAL_DEMO_CREDENTIAL = 'refused-demo-not-a-valid-credential';

/** What a Mock run sends the local stand-in: a fixed placeholder, never the main agent's key (a stand-in started with AWS_MOCK_REQUIRE_BEARER wants one). */
export const MOCK_STAND_IN_CREDENTIAL = 'mock-stand-in-not-a-credential';
