import supabase from "../Backend/lib/supabaseClient";
import { isAdminPreview } from "./adminService";
import { previewTeamwork } from "./teamworkPreviewData";

// Teams working together (20261223190000_admin_teamwork.sql). Every call is a
// security-definer RPC that checks the admin's permission again.

async function call(name, args, fallbackMessage) {
  if (isAdminPreview()) return previewTeamwork(name, args);
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const problem = new Error(error.message || fallbackMessage);
    problem.code = error.code;
    throw problem;
  }
  return data;
}

export async function getAccountActivity(userId) {
  return (await call("admin_account_activity", { p_user: userId }, "Unable to load this account's activity.")) || [];
}

export async function getAccountActivityRows(userId, area, { limit = 20, offset = 0 } = {}) {
  return call("admin_account_activity", { p_user: userId, p_area: area, p_limit: limit, p_offset: offset }, "Unable to load this account's activity.");
}

export async function getCaseTeamwork(caseId) {
  return call("admin_case_teamwork", { p_case_id: caseId }, "Unable to open this case.");
}

export async function askTeam(caseId, team, question) {
  return call("admin_ask_team", { p_case_id: caseId, p_team: team, p_question: question }, "Unable to ask this team.");
}

export async function withdrawTeamRequest(requestId) {
  return call("admin_withdraw_team_request", { p_request_id: requestId }, "Unable to take this question back.");
}

export async function answerTeamRequest(requestId, answer, view = null) {
  return call("admin_answer_team_request", { p_request_id: requestId, p_answer: answer, p_view: view }, "Unable to send your answer.");
}

export async function handOverCase(caseId, team, note) {
  return call("admin_hand_over_case", { p_case_id: caseId, p_team: team, p_note: note }, "Unable to hand this case over.");
}

export async function addTeamCaseNote(caseId, body, mentions = []) {
  return call("admin_case_note", { p_case_id: caseId, p_body: body, p_mentions: mentions }, "Unable to add the note.");
}

export async function getTeamInbox() {
  return (await call("admin_team_inbox", {}, "Unable to load team requests.")) || { waiting: [], asked: [], decisions: [], count: 0 };
}

export async function getAccountJointDecisions(userId) {
  return (await call("admin_account_joint_decisions", { p_user: userId }, "Unable to load joint decisions.")) || { canPropose: false, rows: [] };
}

export async function proposeJointDecision({ userId, status, reason, teams, sectors = ["all"], expiresAt = null, caseId = null }) {
  return call("admin_propose_joint_decision", {
    p_user: userId, p_status: status, p_reason: reason, p_teams: teams, p_sectors: sectors, p_expires_at: expiresAt || null, p_case_id: caseId || null,
  }, "Unable to ask the teams.");
}

export async function decideJointDecision(decisionId, action, text = "") {
  return call("admin_decide_joint_decision", { p_decision_id: decisionId, p_action: action, p_text: text }, "Unable to save this decision.");
}
