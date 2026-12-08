import { CodeReviewOrchestrator } from './orchestrator.js';

const orchestrator = new CodeReviewOrchestrator();
const result = await orchestrator.reviewPullRequest('octocat', 'Hello-World', 1);
console.log(JSON.stringify(result, null, 2));
