import { Router, Response, Request } from "express";
import { route } from "@fosscord/api";

const router = Router();

router.get("/", route({}), (req: Request, res: Response) => {
	// TODO:
	// res.json([]).status(200);

	res.json([
		{
			id: "100000000000000001",
			type: 1,
			invalid: false,
			flags: 0,
			brand: "visa",
			last_4: "4242",
			expires_month: 2,
			expires_year: 2042,
			billing_address: {
				name: "Fosscord User",
				line_1: "123 Localhost St",
				line_2: null,
				city: "Internet",
				state: "CA",
				country: "US",
				postal_code: "90210"
			},
			country: "US",
			payment_gateway: 1,
			default: true
		}
	]);
});

export default router;
