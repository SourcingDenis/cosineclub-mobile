import { handleProxy } from '../lib/proxy.js';

const handler = (request) => handleProxy(request);

export { handler as GET, handler as POST, handler as PUT, handler as DELETE };
