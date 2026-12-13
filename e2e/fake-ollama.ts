/**
 * A stand-in for a local Ollama, started only by Playwright, on loopback. It exists because job
 * drafts never use the demo provider: they need an Ollama endpoint that passes the local-only
 * check. It answers /api/chat with a canned draft built only from the facts in the request (so
 * the output passes grounding) and keeps every request body so a test can inspect what was sent.
 * It is NOT a model: nothing here says anything about real model quality.
 */
import http from "node:http";

const PORT = Number(process.env.FAKE_OLLAMA_PORT ?? 11499);

type Fact = { id: string; text: string };
type Input = { job: { title: string; company: string }; facts: Fact[] };

const received: string[] = [];

function answer(task: "cv" | "cover", input: Input) {
  const byId = (prefix: string) => input.facts.filter((fact) => fact.id.startsWith(prefix));
  const headline = input.facts.find((fact) => fact.id === "headline");
  const years = input.facts.find((fact) => fact.id === "years");
  const skills = byId("skill:");
  const evidence = byId("evidence:");
  const names = skills.map((skill) => skill.text.split(",")[0]);
  const yearsNumber = years?.text.match(/\d+/)?.[0];

  const base = [
    headline?.text ?? "Candidate",
    yearsNumber ? `with ${yearsNumber} years of experience` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const cites = [headline?.id, years?.id, skills[0]?.id].filter((id): id is string => Boolean(id));
  const sentence =
    names.length > 0 ? `${base} working with ${names.slice(0, 2).join(" and ")}.` : `${base}.`;

  if (task === "cv") {
    return {
      schemaVersion: 1,
      summary: { text: sentence, cites },
      bullets: evidence.slice(0, 3).map((fact) => ({ text: fact.text, cites: [fact.id] })),
    };
  }
  return {
    schemaVersion: 1,
    paragraphs: [
      {
        text: `I am applying for the ${input.job.title} role at ${input.job.company}. ${sentence}`,
        cites,
      },
      // The schema asks for two or three paragraphs: evidence, else the skill facts restated.
      ...(evidence.length > 0 ? evidence.slice(0, 2) : skills.slice(0, 1)).map((fact) => ({
        text: fact.text,
        cites: [fact.id],
      })),
    ],
  };
}

/**
 * CV extraction (ADR 0017): returns only what a simple reading of the CV text finds, plus one
 * skill that is not in it, so the e2e run shows grounding dropping it.
 */
function cvAnswer(user: string) {
  const text = user.split("<<<CV\n")[1]?.split("\nCV>>>")[0] ?? "";
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const known = ["TypeScript", "PostgreSQL", "Kubernetes"];
  const role = lines.map((line) => line.match(/^(.+) at (.+), (\d{4}-\d{2})/)).find(Boolean);
  return {
    headline: lines[1] ?? null,
    summary: null,
    location: null,
    skills: [...known.filter((skill) => text.includes(skill)), "COBOL"],
    experience: role
      ? [
          {
            title: role[1],
            organisation: role[2],
            start: role[3],
            end: "present",
            description: null,
          },
        ]
      : [],
    education: [],
    projects: [],
  };
}

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString();
    if (req.method === "GET" && req.url === "/__requests") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(received));
      return;
    }
    if (req.method === "POST" && req.url === "/__reset") {
      received.length = 0;
      res.writeHead(204).end();
      return;
    }
    if (req.method === "POST" && req.url === "/api/chat") {
      received.push(body);
      const request = JSON.parse(body) as { messages: { role: string; content: string }[] };
      const system = request.messages.find((m) => m.role === "system")?.content ?? "";
      const user = request.messages.find((m) => m.role === "user")?.content ?? "{}";
      if (system.includes("You extract facts from a candidate's CV")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            model: "e2e-fake-model",
            message: { role: "assistant", content: JSON.stringify(cvAnswer(user)) },
            done: true,
            done_reason: "stop",
            prompt_eval_count: 40,
            eval_count: 40,
          }),
        );
        return;
      }
      const task = system.includes("tailor the candidate's CV text")
        ? "cv"
        : system.includes("cover letter")
          ? "cover"
          : null;
      if (!task) {
        res.writeHead(400).end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          model: "e2e-fake-model",
          message: { role: "assistant", content: JSON.stringify(answer(task, JSON.parse(user))) },
          done: true,
          done_reason: "stop",
          prompt_eval_count: 40,
          eval_count: 40,
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`fake-ollama listening on ${PORT}`);
});
