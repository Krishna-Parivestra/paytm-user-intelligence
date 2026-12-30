import { config } from '../config.js';

/**
 * Dispatch the one-shot AppsFlyer worker on GitHub Actions for hosted deployments.
 * Local Docker installations continue to use their long-lived queue worker.
 */
export async function dispatchGitHubSyncRunner() {
  if (config.syncRunner !== 'github_actions') {
    return { mode: 'local_worker', dispatched: false };
  }

  const token = config.githubSyncToken;
  const repository = config.githubSyncRepository;
  if (!token || !repository) {
    console.error(JSON.stringify({ event: 'sync.github_dispatch_not_configured' }));
    return {
      mode: 'github_actions',
      dispatched: false,
      error: 'GitHub sync runner is not fully configured. Check the Vercel environment variables.',
    };
  }

  const workflow = encodeURIComponent(config.githubSyncWorkflow);
  const url = `https://api.github.com/repos/${repository}/actions/workflows/${workflow}/dispatches`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: config.githubSyncRef }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 204) {
      // Avoid logging response bodies: they may contain repository metadata.
      console.error(JSON.stringify({ event: 'sync.github_dispatch_failed', status: response.status }));
      return {
        mode: 'github_actions',
        dispatched: false,
        error: `GitHub rejected the worker dispatch (HTTP ${response.status}). Check token permissions, repository, workflow filename and branch.`,
      };
    }
    console.info(JSON.stringify({ event: 'sync.github_dispatch_succeeded', repository, workflow: config.githubSyncWorkflow, ref: config.githubSyncRef }));
    return { mode: 'github_actions', dispatched: true };
  } catch (error) {
    console.error(JSON.stringify({ event: 'sync.github_dispatch_error', message: String(error?.message || 'network error') }));
    return {
      mode: 'github_actions',
      dispatched: false,
      error: 'Could not reach GitHub Actions. The sync job remains queued; retry the sync request after checking GitHub connectivity.',
    };
  }
}
