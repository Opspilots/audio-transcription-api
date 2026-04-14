// Global test setup
// Integration tests require DATABASE_URL and REDIS_URL env vars
// (set by docker-compose.test.yml or CI service containers)

// Ensure OPENAI_API_KEY is present so env.ts validates without error.
// Integration tests mock addTranscriptionJob so the key is never sent to OpenAI.
if (!process.env.OPENAI_API_KEY) {
  process.env.OPENAI_API_KEY = 'test-openai-key-not-used-in-tests';
}
