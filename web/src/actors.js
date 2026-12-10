// This lab's own actor ids, added to the shared registry so every Evidence view names them and colours their lane
// (an unknown id is drawn grey under its raw id). The vendored table itself is not edited.
import { ACTORS } from "./evidence/lanes";

const add = (id, label, initials, lane, role) => { ACTORS[id] ??= { label, initials, lane, role, sees: "what its own steps show", never: "another actor's key" }; };

add("main", "Main agent", "MN", "agent", "The agent you talk to (the concierge on the A2A tab). It sends each call under its own agent key.");
add("analyst", "Analyst", "AN", "a2a", "The second agent, reached over A2A. It calls the data tools and answers the concierge.");
add("Gateway", "AI Gateway", "GW", "gateway", "The Privilege AI Gateway. It checks each call before passing it on.");
add("AWS agent", "AWS agent", "AW", "a2a", "The agent hosted in AWS, reached through the gateway.");
add("AWS STS", "AWS STS", "ST", "idp", "Issues the short-lived role session.");
add("AI Guard", "Bedrock guardrail", "BG", "authorize", "Inspects the model call.");
add("model", "Model", "MD", "llm", "The model that answers.");
add("custodian", "Custodian", "CU", "browser", "The person who owns the agent key.");
