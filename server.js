import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(join(__dirname, 'public')));

// Health endpoint for ops/load balancers.
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// SPA fallback: every non-API route serves index.html so client-side
// routing (if added later) works on refresh.
app.get('*', (_req, res) => {
  res.sendFile(join(__dirname, 'public', 'index.html'));
});

const server = createServer(app);
server.listen(PORT, () => {
  console.log(`Pawnshop server listening on http://localhost:${PORT}`);
});

export default server;
