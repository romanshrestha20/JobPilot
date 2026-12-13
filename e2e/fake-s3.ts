/**
 * A stand-in for an S3-compatible bucket, started only by Playwright, on loopback. The e2e web
 * server is a production build, which refuses local-disk storage (ADR 0017), so the web and the
 * worker share this instead. It keeps objects in memory and answers PUT, GET and DELETE on
 * `/{bucket}/{key}`; it checks that requests are signed but does not verify signatures (the
 * signer is checked against AWS's published example in src/lib/storage/sigv4.test.ts).
 */
import http from "node:http";

const PORT = Number(process.env.FAKE_S3_PORT ?? 11498);
const objects = new Map<string, Buffer>();

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const key = req.url ?? "";
    if (req.method === "GET" && key === "/__objects") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([...objects.keys()]));
      return;
    }
    if (!String(req.headers.authorization ?? "").startsWith("AWS4-HMAC-SHA256 Credential=")) {
      res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
      return;
    }
    if (req.method === "PUT") {
      objects.set(key, Buffer.concat(chunks));
      res.writeHead(200).end();
    } else if (req.method === "GET") {
      const body = objects.get(key);
      if (!body) res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
      else res.writeHead(200, { "content-length": body.length }).end(body);
    } else if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204).end();
    } else {
      res.writeHead(405).end();
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`fake-s3 listening on ${PORT}`);
});
