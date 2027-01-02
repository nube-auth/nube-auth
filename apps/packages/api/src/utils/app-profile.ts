import { appUserQueries, type Database, type users } from "../db/index.ts";

type User = Pick<typeof users.$inferSelect, "id" | "name" | "avatar_url" | "primary_email_verified">;

/**
 * What an app may see of these people besides their address. Someone shares their name and picture
 * with an app by signing in to it. Until then they stay hidden: knowing an address is enough to add a
 * person to an app, and must not be enough to look them up. An address nobody has signed in with yet
 * has only what an app wrote there.
 */
export async function appProfiles(db: Database, appId: number, people: User[]) {
	const signedIn = await appUserQueries.findSignedIn(
		db,
		appId,
		people.map((person) => person.id),
	);
	return (person: User) =>
		signedIn.has(person.id) || !person.primary_email_verified
			? { name: person.name, avatarUrl: person.avatar_url }
			: { name: null, avatarUrl: null };
}
