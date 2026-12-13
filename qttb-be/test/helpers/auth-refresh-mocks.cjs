// Test double for @config/lib/auth-refresh-http: no Redis, no cookies, only the shape auth.ts reads.
module.exports = () => ({
    refreshStore: () => ({ epochFor: async () => 'epoch' }),
    issueLogin: async (req, _res, user) => {
        req.session.refreshFamilyId = 'family';
        return { accessToken: `test-token-${user.id}`, user, refreshEnabled: true };
    },
    refreshLogin: async () => ({}),
    logoutRefresh: async () => {},
});
