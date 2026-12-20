import Button from "@client/components/Button"
import RegionSelector from "@client/components/RegionSelector"
import { authClient } from "@client/lib/auth-client"
import { client } from "@client/lib/api-client"
import { clientURL } from "@client/lib/urls"
import { queryOptions, useQuery } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { userAccountsQuery } from "@client/lib/queries"
import { queryClient } from "@client/lib/query-client"
import { useRevalidator } from "react-router"
import PageHeader from "@client/components/PageHeaders"

const shopRegionsQuery = queryOptions({
	queryKey: ["shopRegions"],
	queryFn: async () => {
		const res = await client.api.shop.regions.$get()
		const data = await res.json()
		return data.regions
	}
})

function Onboarding() {
	const { revalidate } = useRevalidator()
	const [region, setRegion] = useState<string>()
	const { data: accounts } = useQuery(userAccountsQuery)
	const { data: regions } = useQuery(shopRegionsQuery)

	const connected = useMemo(() => accounts?.some((a) => a.providerId === "hackatime"), [accounts])
	const onRegionChange = async (value: string) => {
		setRegion(value)
		await authClient.updateUser({ regionId: value })
		await queryClient.invalidateQueries({ queryKey: ["session"] })
		revalidate()
	}


	return <main className="w-full p-4 min-h-screen flex flex-col gap-2">
		<PageHeader>Welcome!</PageHeader>

		<div className="border-4 w-fit rounded-md bg-egg-yellow border-dark-red p-2 text-dark-red">
			<h2 className="text-2xl">Region</h2>
			{regions ? (
				<RegionSelector regions={regions} region={region || regions[0]!.id} setRegion={onRegionChange} />
			) : (
				<p>loading regions. please wait.</p>
			)}
		</div>

		<div className="border-4 w-fit rounded-md bg-egg-yellow border-dark-red p-2 text-dark-red">
			<h2 className="text-2xl">Hackatime</h2>
			<div className="flex items-center">
				<span className={`p-2 rounded-md ${connected ? "text-green-400" : "text-red-400"}`}>{connected ? "Connected" : "Not connected"}</span>
				{!connected && (
					<Button className="border-2" onClick={async () => {
						await authClient.linkSocial({
							provider: "hackatime",
							callbackURL: clientURL("/onboarding").toString()
						})

					}}>Connect</Button>
				)}
			</div>
		</div>
	</main >
}

export default Onboarding
