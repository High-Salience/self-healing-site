// Stands in for host/agent.php in the tests that keep the site in memory. The real one is tested in agent.mjs.
import { createHash, createHmac } from "node:crypto";
export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const agentToken = (secret, domain) => createHmac("sha256", secret).update(domain).digest("hex");
// files: name -> text. serve(path) -> [code, Location]. Returns what it did.
export async function helper({ call, domain, secret, files, backups, serve, refuse }) {
  let done = [], watch = []; const did = [];
  for (let round = 0; round < 4; round++) {
    const body = { domain, ht: Buffer.from(files[".htaccess"] || "").toString("base64"), files: Object.fromEntries(watch.map((f) => [f, files[f] === undefined ? null : sha(files[f])])), done };
    const r = await call("/api/agent", { method: "POST", headers: { Authorization: "Bearer " + agentToken(secret, domain) }, body: JSON.stringify(body) }), a = await r.json();
    if (r.status !== 200) throw new Error("helper refused: " + r.status);
    const news = JSON.stringify(a.watch) !== JSON.stringify(watch); watch = a.watch; done = [];
    for (const j of a.jobs) {
      const next = Buffer.from(j.body, "base64").toString(), old = files[j.rel]; let ok = true, msg = "put back";
      if (sha(next) !== j.sha) [ok, msg] = [false, "the copy did not arrive whole"];
      else if (refuse) [ok, msg] = [false, "could not write the file"];
      else if (j.base && sha(old || "") !== j.base) [ok, msg] = [false, "the server rules changed in the meantime"];
      else {
        if (old !== undefined) backups[Date.now() + "-" + Object.keys(backups).length + "__" + j.rel.replaceAll("/", "__")] = old;
        files[j.rel] = next;
        if (j.rel === ".htaccess") {
          const [home] = serve("/"), [c, to] = j.test ? serve(j.test.from) : [0, ""], right = j.test && c === 301 && to === `https://${domain}${j.test.to}`;
          if (home !== 200 || (j.test && (j.test.gone ? right : !right))) { files[j.rel] = old; [ok, msg] = [false, "it didn't pass its test, so the old rules went straight back"]; }
        }
      }
      done.push({ id: j.id, ok, msg, was: old === undefined ? "missing" : "changed" }); did.push(j.rel + ": " + msg);
    }
    if (!done.length && !news) break;
  }
  return did;
}
