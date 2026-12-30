import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { TestOp, TestOpInput, TestOpOutput } from '@shared/clinicTests';
import { errorText } from '@/utils/errorText';

export async function testsCall<K extends TestOp>(operation: K, input: TestOpInput<K>): Promise<TestOpOutput<K>> {
  try {
    return (await window.clinic.tests.call(operation, input)) as TestOpOutput<K>;
  } catch (err) {
    // Electron puts its own words before the message of a failed call.
    throw new Error(errorText(err instanceof Error ? err.message : String(err)));
  }
}

/** All keys start with 'tests', which the realtime hook reloads after any change. */
export function useTestsQuery<K extends TestOp>(operation: K, input: TestOpInput<K>, enabled = true): UseQueryResult<TestOpOutput<K>> {
  return useQuery({ queryKey: ['tests', operation, input ?? null], queryFn: () => testsCall(operation, input), enabled });
}
