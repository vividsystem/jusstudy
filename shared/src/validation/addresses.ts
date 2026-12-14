import z from "zod"

export const addressSchema = z.object({
	id: z.uuid(),
	firstname: z.string().nonempty().max(256),
	lastname: z.string().nonempty().max(256),
	address_first_line: z.string().nonempty().max(256),
	address_second_line: z.string().max(128).optional(),
	city: z.string().nonempty().max(64),
	state: z.string().nonempty().max(128),
	postal_code: z.string().max(64).nonempty(),
	country: z.string().max(128).nonempty(),
	userId: z.string().nonempty()
})


export const NewAddressRequestSchema = addressSchema.omit({
	id: true,
	userId: true
})

export const NewAddressResponseSchema = z.object({
	address: addressSchema
})

export const AddressesResponseSchema = z.object({
	addresses: z.array(addressSchema)
})
