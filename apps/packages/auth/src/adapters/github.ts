import { pingpongFetch } from "../pingpong.js";
import {
	type GitHubEmail,
	GitHubEmailsSchema,
	GitHubTokenResponseSchema,
	GitHubUserSchema,
	OAuthErrorSchema,
} from "../schemas/index.js";
import type { OAuthAdapter, OAuthProfile } from "../types/index.js";

/**
 * GitHub OAuth configuration
 */
interface GitHubOAuthConfig {
	clientId: string;
	clientSecret: string;
}

interface TokenResponse {
	accessToken: string;
	refreshToken?: string | undefined;
	expiresIn?: number | undefined;
}

/**
 * GitHub OAuth adapter
 * Implements OAuth 2.0 for GitHub with validated responses
 */
export class GitHubOAuthAdapter implements OAuthAdapter {
	private clientId: string;
	private clientSecret: string;
	private readonly authorizationEndpoint = "https://github.com/login/oauth/authorize";
	private readonly tokenEndpoint = "https://github.com/login/oauth/access_token";
	private readonly userEndpoint = "https://api.github.com/user";
	private readonly userEmailEndpoint = "https://api.github.com/user/emails";

	constructor(config: GitHubOAuthConfig) {
		this.clientId = config.clientId;
		this.clientSecret = config.clientSecret;
	}

	/**
	 * Generate GitHub authorization URL
	 */
	getAuthorizationUrl(state: string, redirectUri: string): string {
		const params = new URLSearchParams({
			client_id: this.clientId,
			redirect_uri: redirectUri,
			scope: "user:email",
			state,
			allow_signup: "true",
		});

		return `${this.authorizationEndpoint}?${params.toString()}`;
	}

	/**
	 * Exchange authorization code for tokens with validated response
	 */
	async exchangeCodeForTokens(code: string, redirectUri: string): Promise<TokenResponse> {
		const response = await pingpongFetch(this.tokenEndpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				Accept: "application/json",
			},
			body: new URLSearchParams({
				code,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				redirect_uri: redirectUri,
			}),
		});

		if (!response.ok()) {
			const errorText = response.body;
			throw new Error(`Failed to exchange code for token: ${response.status} ${errorText}`);
		}

		// Get response data - handle both response.data and manual JSON parsing
		let rawData = response.data;
		if (!rawData && response.body) {
			// Fallback: manually parse if response.data not available
			try {
				rawData = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
			} catch {
				throw new Error(`Failed to parse token response: ${response.body}`);
			}
		}

		// Check for OAuth error response
		const errorResult = OAuthErrorSchema.safeParse(rawData);
		if (errorResult.success && errorResult.data.error) {
			throw new Error(errorResult.data.error_description || errorResult.data.error);
		}

		const data = GitHubTokenResponseSchema.parse(rawData);

		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresIn: data.expires_in,
		};
	}

	/**
	 * Fetch user profile using access token with validated response
	 */
	async fetchUserProfile(accessToken: string): Promise<OAuthProfile> {
		// Fetch user data
		const userResponse = await pingpongFetch(this.userEndpoint, {
			headers: {
				Authorization: `Bearer ${accessToken}`,
				Accept: "application/json",
			},
		});

		if (!userResponse.ok()) {
			const errorText = userResponse.body;
			throw new Error(`Failed to fetch user profile: ${userResponse.status} ${errorText}`);
		}

		// v1.4.0+: response.data is auto-parsed JSON
		const rawUserData = userResponse.data;
		const userData = GitHubUserSchema.parse(rawUserData);

		// Sign-in trusts this address, for invitations among other things, so take only one that
		// GitHub has verified. The email on the profile itself does not say whether it is.
		const emailResponse = await pingpongFetch(this.userEmailEndpoint, {
			headers: {
				Authorization: `Bearer ${accessToken}`,
				Accept: "application/json",
			},
		});
		if (!emailResponse.ok()) {
			throw new Error(`Failed to fetch GitHub emails: ${emailResponse.status}`);
		}
		const verified = GitHubEmailsSchema.parse(emailResponse.data).filter((e: GitHubEmail) => e.verified);
		const email = (verified.find((e: GitHubEmail) => e.primary) ?? verified[0])?.email;
		if (!email) throw new Error("This GitHub account has no verified email address");

		return {
			id: String(userData.id),
			email,
			name: userData.name || userData.login,
			picture: userData.avatar_url,
		};
	}

	/**
	 * Complete OAuth flow: exchange code and fetch profile
	 */
	async exchangeToken(code: string, redirectUri: string): Promise<OAuthProfile> {
		const tokens = await this.exchangeCodeForTokens(code, redirectUri);
		return this.fetchUserProfile(tokens.accessToken);
	}
}
