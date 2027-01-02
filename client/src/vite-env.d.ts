/// <reference types="vite/client" />

interface Window {
	umami?: {
		track: (eventName: string) => void
	}
}
