import { Link } from 'react-router-dom'
import { EmptyState } from '../components/ui/Card'

export default function NotFoundPage() {
  return <EmptyState title="Page not found" description="The page you are looking for does not exist." action={<Link to="/dashboard" className="text-sm text-indigo-600">Go to dashboard</Link>} />
}
