import HackclubLogo from "@client/components/HackclubLogo";
import { authClient } from "../lib/auth-client";
import { clientURL } from "../lib/urls";
import Button from "@client/components/Button";
import RewardBox from "@client/components/RewardBox";
import { useState, type FormEvent } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { useSearchParams } from "react-router";

import colorBanner1 from "@client/assets/ColorBanner_1.svg";

const rewardItems = [
	{ src: "/reward/book.webp", label: "Books' Grant" },
	{ src: "/reward/chair.webp", label: "Office Chair" },
	{ src: "/reward/domain.webp", label: "Domain Grant" },
	{ src: "/reward/macbook.webp", label: "Laptop" },
	{ src: "/reward/notebook.webp", label: "Notebook" },
	{ src: "/reward/rubberduck.webp", label: "Rubber Duck" },
	{ src: "/reward/stationary.webp", label: "Stationery" },
	{ src: "/reward/apple-pencil.webp", label: "Stylus" },
	{ src: "/reward/ipad.webp", label: "Tablet" },
	{ src: "/reward/codecrafters.webp", label: "Code Crafters Membership" },
] as const;

const rotations = [3, -4, 2, -5, 4, -2, 5, -3, 2, -4]

const LandingContent = ({ onStart }: { onStart: (ev: React.MouseEvent) => void }) => (
	<>
		<div className="flex lg:h-32 overflow-clip">
			<img src="/logo_landing.svg" alt="jus'study logo" />
		</div>

		<p className="text-base sm:text-lg lg:text-4xl 2xl:text-5xl text-[#282828]">
			A Hack Club <span>You Ship, We Ship</span> where students build projects that help with studying, focus, learning, or school life, and earn prizes for shipping real work.
		</p>

		<ul className="text-sm sm:text-md lg:text-2xl 2xl:text-3xl list-disc list-inside font-bold text-[#282828]">
			<li className="whitespace-normal">Build apps, tools, hardware, or experiments related to something you're studying</li>
			<li className="whitespace-normal">Upload your project with a short write-up</li>
			<li className="whitespace-normal">Earn prizes based on effort, creativity, and usefulness</li>
		</ul>

		<div className="flex flex-col sm:flex-row flex-wrap gap-4 lg:gap-8 2xl:gap-10 text-base sm:text-lg lg:text-3xl 2xl:text-4xl justify-start items-center">
			<Button
				onClick={onStart}
				className="w-full sm:w-auto text-center bg-dark-red text-egg-yellow border-4 border-egg-yellow"
			>
				Start
			</Button>
			<Button
				href="/guides"
				className="w-full sm:w-auto text-center bg-dark-red text-egg-yellow border-4 border-egg-yellow"
			>
				See Beginner Guides
			</Button>
		</div>

		<p className="text-sm sm:text-md lg:text-2xl 2xl:text-3xl font-bold opacity-80 text-[#282828]">
			Run by students. Backed by Brendan at <a href="https://hackclub.com" target="_blank" rel="noreferrer" className="underline hover:opacity-100 transition-opacity">Hack Club</a>
		</p>
	</>
);


const rewardItemsWithRotations = rewardItems.map((item, i) => {
	return { ...item, rotation: rotations[i % rotations.length]! };
});

function MarqueeRow({ items, direction }: {
	items: typeof rewardItemsWithRotations;
	direction: 'left' | 'right';
}) {
	const animClass = direction === 'left' ? 'animate-marquee-left' : 'animate-marquee-right';

	return (
		<div className="overflow-hidden p-4">
			<ul className={`flex w-max gap-4 ${animClass} hover:[animation-play-state:paused]`}>
				{[...items, ...items].map((item, idx) => (
					<li key={idx} className="shrink-0" aria-hidden={idx >= items.length}>
						<RewardBox src={item.src} label={item.label} rotationDeg={item.rotation} />
					</li>
				))}
			</ul>
		</div>
	);
}

export function RewardCarousel() {
	return (
		<div className="w-full flex flex-col">
			<div className="bg-egg-yellow py-12">
				<MarqueeRow items={rewardItemsWithRotations} direction="left" />
			</div>
			<div className="bg-beige py-12">
				<MarqueeRow items={rewardItemsWithRotations} direction="right" />
			</div>
		</div>
	);
}

function FAQSection({ question, answer }: { question: string, answer: React.ReactNode }) {
	const [open, setOpen] = useState(false)
	return (
		<div className="border-dark-red border-2 text-dark-red bg-egg-yellow rounded-2xl lg:rounded-4xl text-xl sm:text-2xl md:text-3xl lg:text-3xl w-full">
			<div className="flex flex-row justify-between items-center p-2 lg:p-4" onClick={() => setOpen(!open)}>
				<h3>{question}</h3>
				{open ? (
					<ChevronDown className="size-8" />
				) : <ChevronLeft className="size-8" />}
			</div>
			{open && (<>
				<div className="border-t-dark-red border-t-4 p-4">
					{answer}
				</div>
			</>)}

		</div>
	)

}
function FAQ() {
	return (
		<div className="w-full flex flex-col items-center py-16">

			<h2 className="text-4xl lg:text-8xl">FAQ</h2>
			<div className="flex flex-col gap-4 sm:w-2/3 md:w-1/2">
				<FAQSection question="What is this?" answer={(<p>
					Jus'STUDY is a YSWS event organized by high schoolers for high schoolers. It is focused specifically on improving the way we learn. Whether it's a software app to track your grades or a hardware device to keep your desk organised, if it helps you study, it belongs here.
				</p>)} />
				<FAQSection question="How much does it cost?" answer={(<p>100% free - all the prizes are donated to us or paid for by us! (customs might occur)</p>)} />
				<FAQSection question="Am I eligible to participate?" answer={(<p>Jus'STUDY is for high schoolers! You need to be 13-18 years old to participate.</p>)} />
				<FAQSection question="When will this end?" answer={(<p>This info will be released soon. Stay Tuned!</p>)} />
				<FAQSection question="I am a beginner can I still participate?" answer={(<p>Yes! We also have guides available to help you learn new topics</p>)} />
				<FAQSection question="How will I track my time?" answer={(<div>We use <a href="https://hackatime.hackclub.com/" className="underline underline-offset-2">Hackatime</a>.</div>)} />
				<FAQSection question="What is HackClub?" answer={(<p>Hack Club is a 501(c)(3) nonprofit and network of 60k+ technical high schoolers.</p>)} />
			</div>


		</div>
	)
}

function Footer() {
	return (
		<footer className="relative h-fit w-full flex flex-col justify-end">
			<img src="/ColorBanner_5.svg" alt="Banner" className="w-full h-auto block z-10 top-0 left-0 right-0" onContextMenu={(e) => e.preventDefault()} loading="lazy" />
			<div className='flex flex-col items-center justify-center z-20 w-full h-1/2 top-1/2 absolute p-4 gap-8'>
				<div>
					<h2 className="text-white lg:text-5xl py-2 text-left w-full">Our staff</h2>
					<div className="grid grid-flow-col-dense items-center gap-4 px-4">
						<img src="/signatures/michael.webp" alt='signature' className="max-h-30 w-auto object-contain self-start" loading="lazy" />
						<img src="/signatures/Rishaan.webp" alt='signature' className="max-h-30 w-auto object-contain self-start" loading="lazy" />
						<img src="/signatures/nok.webp" alt='signature' className="max-h-30 w-auto object-contain self-start" loading="lazy" />
						<img src="/signatures/aoishik.webp" alt='signature' className="max-h-30 w-auto object-contain self-start" loading="lazy" />
						<img src="/signatures/vivid.webp" alt='signature' className="max-h-30 w-auto object-contain self-start" loading="lazy" />
					</div>
				</div>

				<div className="flex flex-row gap-4 text-beige">
					<a href="https://hackclub.com/privacy-and-terms" className="underline hover:opacity-100 transition-opacity">Terms & Privacy Policy</a>
					<a href="https://forms.hackclub.com/bounty" className="underline hover:opacity-100 transition-opacity">Fulfillment bounty</a>
					<a href="https://security.hackclub.com/" className="underline hover:opacity-100 transition-opacity">Security</a>
				</div>
			</div>
		</footer>
	)
}
function StagingLogin() {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState(false);

	async function signIn(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		setPending(true);
		setError(false);

		try {
			const result = await authClient.signIn.email({
				email: String(data.get("email")),
				password: String(data.get("password")),
				rememberMe: false,
			});
			if (result.error) {
				setError(true);
				return;
			}
			window.location.assign("/home");
		} catch {
			setError(true);
		} finally {
			setPending(false);
		}
	}

	return (
		<main className="min-h-screen bg-beige px-6 py-16 text-dark-red">
			<form className="mx-auto flex max-w-sm flex-col gap-5" onSubmit={signIn}>
				<img src="/logo_landing.svg" alt="Jus’Study" className="w-64" />
				<h1 className="text-3xl font-bold">Staging sign-in</h1>
				<label className="flex flex-col gap-1">
					Test account email
					<input className="rounded border p-2" name="email" type="email" autoComplete="username" required />
				</label>
				<label className="flex flex-col gap-1">
					Password
					<input className="rounded border p-2" name="password" type="password" autoComplete="current-password" required />
				</label>
				<button className="rounded bg-dark-red p-3 text-egg-yellow" disabled={pending}>
					{pending ? "Signing in…" : "Sign in"}
				</button>
				{error && <p role="alert">Sign-in failed. Check your test credentials and try again.</p>}
			</form>
		</main>
	);
}

export default function Component() {
	const [params] = useSearchParams()

	const login = async (ev: React.MouseEvent) => {
		ev.preventDefault();
		const raw = params.get("redirectTo")
		const redirectTo = raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/home"
		await authClient.signIn.social({
			provider: "hackclub-auth",
			newUserCallbackURL: clientURL("/onboarding").toString(),
			callbackURL: clientURL(redirectTo).toString()
		});
	};

	if (import.meta.env.VITE_STAGING_LOGIN === "true") return <StagingLogin />;

	return (
		<main className="w-full">
			<div className="max-h-screen mb-40">
				<img src={colorBanner1} alt="Banner" className="w-full h-auto block -z-10 absolute top-0 left-0 right-0" onContextMenu={(e) => e.preventDefault()} fetchPriority="high" />
				<HackclubLogo />
				{import.meta.env.VITE_HIDE_LOGIN !== "yes" && (
					<button
						onClick={login}
						className="fixed top-8 right-8 lg:top-12 lg:right-12 text-xl lg:text-3xl 2xl:text-4xl underline opacity-80 hover:opacity-100 transition-opacity cursor-pointer text-[#282828] z-20"
					>
						Login
					</button>
				)}

				<div className="left-0 w-full pointer-events-none">
					<div className="pointer-events-auto flex flex-col w-5/6 mx-auto mt-24 sm:mt-48 lg:mt-30 2xl:mt-72 gap-4 2xl:gap-10">
						<LandingContent onStart={login} />
					</div>
				</div>
			</div>

			<RewardCarousel />
			<FAQ />
			<Footer />
		</main >
	);
}
