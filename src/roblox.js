"use strict";
// Roblox lookups for /eligible and /community.
// Join dates come from Roblox Open Cloud and need ROBLOX_API_KEY. Without it the bot can still see who is (not) a member.
const { logErr } = require("./util");

const DAY = 86400e3;
const API_KEY = () => (process.env.ROBLOX_API_KEY || "").trim();
const groupUrl = (id) => `https://www.roblox.com/communities/${id}`;
const profileUrl = (id) => `https://www.roblox.com/users/${id}/profile`;

async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw Object.assign(new Error(`Roblox answered ${r.status}`), { status: r.status });
  return r.json();
}

/** Group ID from a community link (or a plain ID). null when it can’t be read. */
function parseCommunity(input) {
  const s = String(input).trim();
  if (/^\d{1,15}$/.test(s)) return s;
  return /^(?:https?:\/\/)?(?:[\w-]+\.)*roblox\.com\/(?:[a-z-]{2,7}\/)?(?:communities|groups|share\/g)\/(\d{1,15})(?:[/?#]|$)/i.exec(s)?.[1] || null;
}

/** { id, name } or null when there is no such community. */
async function getGroup(id) {
  try {
    const g = await api(`https://groups.roblox.com/v1/groups/${id}`);
    return { id: String(g.id), name: g.name };
  } catch (e) {
    if (e.status === 400 || e.status === 404) return null;
    throw e;
  }
}

/** { id, name, displayName } or null when nobody has that username. */
async function getUser(username) {
  const r = await api("https://users.roblox.com/v1/usernames/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ usernames: [username], excludeBannedUsers: false }),
  });
  return r.data?.[0] || null;
}

async function getAvatar(userId) {
  const r = await api(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=false`).catch(() => null);
  return r?.data?.[0]?.imageUrl || null;
}

/** When the user joined (ms), or null when they aren’t a member. */
async function joinedAt(groupId, userId) {
  const filter = encodeURIComponent(`user == 'users/${userId}'`);
  const r = await api(`https://apis.roblox.com/cloud/v2/groups/${groupId}/memberships?maxPageSize=10&filter=${filter}`, { headers: { "x-api-key": API_KEY() } });
  const m = (r.groupMemberships || []).find((x) => x.user === `users/${userId}`);
  if (!m) return null;
  const t = Date.parse(m.createTime);
  if (!Number.isFinite(t)) throw new Error("no join date in Roblox’s answer");
  return t;
}

/**
 * Checks one user against every community. Each result has a state:
 * eligible | waiting (member, not long enough yet) | notmember | nodate (member, join date unknown) | error
 */
async function checkAll(communities, userId, now = Date.now()) {
  let publicList = null; // public list of the user’s groups (no join dates), fetched once and only when needed
  const isMember = async (gid) => {
    publicList = publicList || api(`https://groups.roblox.com/v1/users/${userId}/groups/roles`);
    return ((await publicList).data || []).some((x) => String(x.group?.id) === String(gid));
  };
  return Promise.all(
    communities.map(async (c) => {
      if (API_KEY()) {
        try {
          const joined = await joinedAt(c.id, userId);
          if (joined == null) return { ...c, state: "notmember" };
          const readyAt = joined + c.days * DAY;
          return { ...c, state: now >= readyAt ? "eligible" : "waiting", joined, readyAt };
        } catch (e) {
          logErr(`roblox join date (${c.name})${e.status === 401 || e.status === 403 ? " — check ROBLOX_API_KEY" : ""}`, e);
        }
      }
      try {
        return { ...c, state: (await isMember(c.id)) ? "nodate" : "notmember" };
      } catch (e) {
        logErr(`roblox membership (${c.name})`, e);
        return { ...c, state: "error" };
      }
    })
  );
}

module.exports = { DAY, API_KEY, groupUrl, profileUrl, parseCommunity, getGroup, getUser, getAvatar, checkAll };
