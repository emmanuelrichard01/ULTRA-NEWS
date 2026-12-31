/**
 * Evaluation Scorecard API Client
 *
 * Fetches deterministic Phase 5 editorial, epistemic honesty, syndication
 * collapse, security, and MCP v5 contract launch gates from the backend.
 */

export interface EvalCaseResult {
  id: string;
  category?: string;
  label?: string;
  passed: boolean;
  failures: string[];
}

export interface ClusteringBenchmarkSummary {
  architecture: string;
  pair_benchmark_size: number;
  cluster_wave_count: number;
  cluster_wave_articles: number;
  calibrator_version?: string | null;
  calibrator_trained_at?: string | null;
  calibrator_cv_metrics?: {
    precision?: number;
    recall?: number;
    f1?: number;
    tp?: number;
    fp?: number;
    fn?: number;
  };
  editorial_gold_labels: number;
  reconciler_actions_logged: number;
  active_storylines: number;
}

export interface EvalScorecardResponse {
  generated_at?: string;
  cached?: boolean;
  dataset_version: string;
  methodology_version: string;
  total_cases: number;
  passed_cases: number;
  failed_cases: number;
  all_gates_passed: boolean;
  metrics: {
    overall_pass_rate: number;
    false_corroboration_rate: number;
    syndication_collapse_accuracy: number;
    epistemic_honesty_rate: number;
    contradiction_detection_rate: number;
    security_and_contract_rate: number;
  };
  clustering_benchmark?: ClusteringBenchmarkSummary;
  cases: EvalCaseResult[];
}

function getApiUrl(): string {
  const raw =
    typeof window === 'undefined'
      ? process.env.API_URL ||
        process.env.NEXT_PUBLIC_API_URL ||
        'http://localhost:8000'
      : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
  return raw.replace(/\/+$/, '');
}

function serverHeaders(): HeadersInit | undefined {
  if (typeof window !== 'undefined') return undefined;
  const token = process.env.INTERNAL_API_TOKEN;
  return token ? { 'X-Internal-Token': token } : undefined;
}

export async function fetchEvalScorecard(): Promise<EvalScorecardResponse | null> {
  try {
    const res = await fetch(`${getApiUrl()}/api/v1/methodology/evals`, {
      headers: serverHeaders(),
      next: { revalidate: 3600 },
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as Partial<EvalScorecardResponse> | null;
    if (
      !data ||
      typeof data !== 'object' ||
      typeof data.total_cases !== 'number' ||
      !data.metrics ||
      !Array.isArray(data.cases)
    ) {
      return null;
    }
    return data as EvalScorecardResponse;
  } catch {
    return null;
  }
}
