import { Link } from "react-router";

interface BaseParentProps {
	children: React.ReactNode;
	className?: string;
	disabled?: boolean
}

type ButtonProps = {
	href: string
	rel?: string
	target?: string
} & BaseParentProps | {
	onClick?: (ev: React.MouseEvent) => void;
	type?: string
} & BaseParentProps;

export default function Button(props: ButtonProps) {
	const baseStyles = "px-4 py-2 lg:px-10 lg:py-4 2xl:px-12 2xl:py-6 rounded-2xl flex items-center justify-center whitespace-nowrap transition-transform active:scale-95 transform-gpu backface-hidden overflow-hidden";
	const style = `${baseStyles} ${props.disabled ? "pointer-events-none" : ""} ${props.className}`

	if ("href" in props) {
		return props.href.startsWith("/") && !props.href.startsWith("/api") && !props.href.startsWith("/guides") && props.target != "_blank" ? <Link to={props.href} rel={props.rel} target={props.target} className={style}>{props.children}</Link> : (
			<a href={props.href} className={style} target={props.target} rel={props.rel}>
				{props.children}
			</a>
		);
	}

	return (
		<button type={props.type === "button" || props.type === "submit" || props.type === "reset" ? props.type : undefined} onClick={props.onClick} className={`${baseStyles} ${props.className}`} disabled={props.disabled}>
			{props.children}
		</button>
	);
}
