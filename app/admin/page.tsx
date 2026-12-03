import type { Metadata } from 'next';
import { AdminConsole } from './admin-console';
import './admin.css';

export const metadata: Metadata = {
  title: 'Панель администратора · BMBCourses',
  robots: { index: false, follow: false },
};

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ section?: string | string[] }> }) {
  const { section } = await searchParams;
  const initialSection = section === 'courses' || section === 'users' || section === 'choices' || section === 'audit' ? section : 'requests';
  return <AdminConsole initialSection={initialSection}/>;
}
