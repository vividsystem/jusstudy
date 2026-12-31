import { isRouteErrorResponse, Link, useRouteError, useRevalidator } from "react-router"

export default function StaffAccessError() {
	const error = useRouteError()
	const revalidator = useRevalidator()
	const message = isRouteErrorResponse(error) ? String(error.data) : error instanceof Error ? error.message : "Staff access could not be verified."
	return <main className="min-w-0 flex-1 p-6">
		<h1 className="text-3xl">Staff access</h1>
		<p className="my-4" role="alert">{message}</p>
		<div className="flex flex-wrap gap-4">
			<a href="https://nda.hackclub.com/" target="_blank" rel="noreferrer" className="underline">Hack Club NDA</a>
			<button type="button" className="underline" onClick={() => void revalidator.revalidate()}>Try again</button>
			<Link to="/home" className="underline">Back to home</Link>
		</div>
	</main>
}
