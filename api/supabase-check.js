// Supabase connection health check for BCC2 Marketing Radar
// Target path in GitHub: api/supabase-check.js

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({
      ok: false,
      error: 'Method not allowed'
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    return res.status(500).json({
      ok: false,
      error: 'Missing Supabase environment variables',
      checks: {
        hasUrl: Boolean(supabaseUrl),
        hasSecretKey: Boolean(supabaseSecretKey)
      }
    });
  }

  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/topics?select=id,name,category&limit=1`,
      {
        method: 'GET',
        headers: {
          apikey: supabaseSecretKey,
          Authorization: `Bearer ${supabaseSecretKey}`,
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(12000)
      }
    );

    const responseText = await response.text();
    let data;

    try {
      data = responseText ? JSON.parse(responseText) : [];
    } catch {
      data = responseText;
    }

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        error: 'Supabase request failed',
        status: response.status,
        details: data
      });
    }

    return res.status(200).json({
      ok: true,
      message: 'Vercel connected to Supabase successfully',
      table: 'topics',
      rowCountReturned: Array.isArray(data) ? data.length : null,
      environmentChecks: {
        hasUrl: true,
        hasSecretKey: true
      }
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: 'Connection check failed',
      details: error instanceof Error ? error.message : String(error)
    });
  }
}
