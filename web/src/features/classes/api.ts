import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export type ClassSummary = {
  id: number;
  name: string;
  subject: string | null;
  join_code: string;
  requires_approval: number;
  created_at: string;
  teacher_id: number;
  active_count: number;
  pending_count: number;
};

export type Enrollment = {
  student_id: number;
  status: 'active' | 'pending';
  joined_at: string;
  full_name: string;
  username: string | null;
};

// Query keys include the org, so switching organization never shows another org's data
export function useClasses() {
  const { org } = useSession();
  return useQuery({
    queryKey: ['classes', org?.id],
    queryFn: async () => (await api<{ classes: ClassSummary[] }>('/api/classes')).classes
  });
}

export function useClassDetail(classId: number) {
  const { org } = useSession();
  return useQuery({
    queryKey: ['classes', org?.id, classId, 'enrollments'],
    queryFn: () => api<{ class: ClassSummary; enrollments: Enrollment[] }>(`/api/classes/${classId}/enrollments`),
    enabled: Number.isInteger(classId) && classId > 0
  });
}

function useInvalidateClasses() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['classes'] });
}

export function useCreateClass() {
  const invalidate = useInvalidateClasses();
  return useMutation({
    mutationFn: (input: { name: string; subject: string; requiresApproval: boolean }) =>
      api<{ class: ClassSummary }>('/api/classes', { method: 'POST', body: input }),
    onSuccess: invalidate
  });
}

export function useArchiveClass() {
  const invalidate = useInvalidateClasses();
  return useMutation({
    mutationFn: (classId: number) => api(`/api/classes/${classId}/archive`, { method: 'POST' }),
    onSuccess: invalidate
  });
}

export function useSetEnrollment(classId: number) {
  const invalidate = useInvalidateClasses();
  return useMutation({
    mutationFn: ({ studentId, status }: { studentId: number; status: 'active' | 'removed' }) =>
      api(`/api/classes/${classId}/enrollments/${studentId}`, { method: 'POST', body: { status } }),
    onSuccess: invalidate
  });
}

export function useCreateStudent(classId: number) {
  const invalidate = useInvalidateClasses();
  return useMutation({
    mutationFn: (input: { fullName: string; username: string; password: string }) =>
      api(`/api/classes/${classId}/students`, { method: 'POST', body: input }),
    onSuccess: invalidate
  });
}

// Meets the server rule: 8+ characters with upper, lower, number and a special character.
// Ambiguous characters (0/O, 1/l/I) are left out so passwords can be read aloud or written on a board.
export function generateStudentPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*?'];
  const all = sets.join('');
  const rand = (max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0]! % max;
  };
  const chars = sets.map((s) => s[rand(s.length)]!);
  while (chars.length < 10) chars.push(all[rand(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
