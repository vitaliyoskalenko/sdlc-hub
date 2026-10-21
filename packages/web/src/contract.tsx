// The contract merge request, for the contract team: the step's last piece of evidence. It carries the team's sad.md,
// data-model.md and contracts/, as pushed on feat/<slug>, into product-specs; the other teams' leads then sign it off.
// While the contract is only in the person's clone, the card pushes it first, as Share it does on Home.

import { useState } from "preact/hooks";
import { api, type FeatureDetail } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { useApp } from "./ui.tsx";

export function ContractCard({ detail, step }: { detail: FeatureDetail; step: string }) {
  const { me, session, project, savesEnabled, savesWhy } = useApp();
  const st = detail.state.steps.find((s) => s.id === step);
  const slug = detail.state.slug;
  const pending = usePending(slug, "contract");
  const { run, busy, problem } = useAction();
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState<{ ok: boolean; text: string } | null>(null);
  const contract = project.teams.find((t) => t.id === detail.state.contractTeam);
  if (!st?.awaitsContract || !contract || !me.roles.includes("dev") || me.team !== contract.id) return null;
  // The contract is only in this clone until it is pushed; the merge request carries what the remote has.
  const local = st.source === "local-clone" && !pushed?.ok;
  const push = async () => {
    setPushing(true);
    setPushed(await api.push(session.demo ? me.user : undefined, slug));
    setPushing(false);
  };
  const why = !savesEnabled ? (savesWhy ?? "This checkout has no remote to save to.") : local ? "Push it first: the merge request carries what the remote has, so the others review what they can read." : undefined;
  return (
    <div class="card" id="contract-mr">
      <span class="k">The contract merge request</span>
      <p>
        The contract is written. Its merge request to product-specs completes {step}: it carries <code>sad.md</code>, <code>data-model.md</code> and <code>contracts/</code> of {contract.name}'s <code>feat/{slug}</code> into the feature's folder, where the other teams read them. Their leads sign {step} off once it merges.
      </p>
      {local && (
        <div class="row" id="contract-push">
          <span class="badge-step">1</span>
          <button type="button" class="btn pri" id="contract-push-btn" disabled={pushing} onClick={() => void push()}>
            {pushing ? "Pushing…" : `Push feat/${slug}`}
          </button>
          <span class="reason">Your commits are only in your clone of {contract.repo}. From your clone, with your git access; never with force.</span>
        </div>
      )}
      {pushed && <p class={pushed.ok ? "donenote" : "bad-text"} role="status">{pushed.text}</p>}
      {st.unpublished && !local && !pushed && <p class="muted">Pushed: the {contract.name} pipeline publishes it in a minute or two. The merge request does not wait for it.</p>}
      {pending.length ? (
        <PendingList saves={pending} />
      ) : (
        <div class="row">
          {local && <span class="badge-step">2</span>}
          <button type="button" class={`btn${local ? "" : " pri"}`} id="contract-open" disabled={!!why || busy} onClick={() => void run("contract", { slug })}>
            Open the contract merge request
          </button>
          {(why || busy) && <span class="reason">{busy ? "Opening…" : why}</span>}
        </div>
      )}
      {problem}
    </div>
  );
}
