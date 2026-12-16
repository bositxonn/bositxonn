// Pulls public profile data from the GitHub GraphQL API into data.json.
//
// Tokens:
//   PROFILE_TOKEN  a personal token of the profile owner. Sees private work too,
//                  so commits and PRs include private repositories.
//   GITHUB_TOKEN   the Actions token. Sees the public calendar (it already counts
//                  private contributions when the profile shows them), but commit
//                  and PR totals only for public repos. In that mode the commit and
//                  PR numbers from the last owner-token run are kept, so the card
//                  does not suddenly drop.
import { readFile, writeFile, access } from 'node:fs/promises';

const dir = new URL('.', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));

const ownerToken = process.env.PROFILE_TOKEN;
const token = ownerToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (!token) {
  console.error('Set PROFILE_TOKEN or GITHUB_TOKEN.');
  process.exit(1);
}
const mode = ownerToken ? 'owner' : 'public';

const query = `query($login: String!) {
  user(login: $login) {
    login name avatarUrl createdAt
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false,
                 orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        name description stargazerCount
        primaryLanguage { name }
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'profile-cards',
  },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});
const json = await res.json();
if (!res.ok || json.errors) {
  console.error(JSON.stringify(json.errors || json, null, 2));
  process.exit(1);
}
const u = json.data.user;
const cc = u.contributionsCollection;

const dataUrl = new URL('data.json', dir);
let previous = null;
try {
  await access(dataUrl);
  previous = JSON.parse(await readFile(dataUrl, 'utf8'));
} catch {}

let commits = cc.totalCommitContributions;
let prs = cc.totalPullRequestContributions;
let workAsOf = new Date().toISOString().slice(0, 10);
if (mode === 'public' && previous?.work?.mode === 'owner') {
  commits = previous.work.commits;
  prs = previous.work.prs;
  workAsOf = previous.work.asOf;
}

const data = {
  fetchedAt: new Date().toISOString(),
  login: u.login,
  name: u.name,
  avatarUrl: u.avatarUrl,
  createdAt: u.createdAt,
  work: { mode: mode === 'public' && previous?.work?.mode === 'owner' ? 'owner' : mode, commits, prs, asOf: workAsOf },
  calendar: {
    total: cc.contributionCalendar.totalContributions,
    days: cc.contributionCalendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })),
    ),
  },
  repos: {
    total: u.repositories.totalCount,
    list: u.repositories.nodes.map((r) => ({
      name: r.name,
      description: r.description,
      stars: r.stargazerCount,
      language: r.primaryLanguage?.name ?? null,
      languages: r.languages.edges.map((e) => ({ name: e.node.name, size: e.size })),
    })),
  },
};

await writeFile(dataUrl, JSON.stringify(data, null, 2) + '\n');
console.log(
  `data.json: ${data.calendar.total} contributions, ${commits} commits, ${prs} PRs, ` +
    `${data.repos.total} public repos (${mode} token)`,
);
