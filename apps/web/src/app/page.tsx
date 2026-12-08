'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useCloudPilot } from '@/components/CloudPilotProvider';

export default function HomePage() {
  const { user, loading } = useCloudPilot();
  const router = useRouter();

  useEffect(() => {
    if (!loading) {
      router.replace(user ? '/dashboard' : '/login');
    }
  }, [loading, user, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070b14]">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
    </div>
  );
}
