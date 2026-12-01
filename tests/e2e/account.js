// The administrator the end-to-end suite signs in as. An app started elsewhere (the Docker
// test) must be given the same account, or the suite told which one to use.
export const ACCOUNT = {
  username: process.env.E2E_USERNAME ?? 'curator',
  password: process.env.E2E_PASSWORD ?? 'opening-night',
};
