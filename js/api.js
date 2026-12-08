const API_CONFIG = {
  // Ganti dengan URL Web App Google Apps Script hasil deployment Anda
  ENDPOINT_URL: 'https://script.google.com/macros/s/AKfycbz-i5fVJ_gx4oB1MNyMbBfFjifLeJRAkEV_76IYbY1gSAKC_V2JYujncU685fFtpJZ5jg/exec'
};

export const ApiClient = {
  getToken() {
    return sessionStorage.getItem('lc_token') || '';
  },

  setToken(token) {
    if (token) sessionStorage.setItem('lc_token', token);
    else sessionStorage.removeItem('lc_token');
  },

  async call(action, payload = {}, useAuth = true) {
    const body = {
      action,
      payload,
      token: useAuth ? this.getToken() : ''
    };

    const res = await fetch(API_CONFIG.ENDPOINT_URL, {
      method: 'POST',
      body: JSON.stringify(body)
    });

    const json = await res.json();
    if (!json.success) {
      const err = new Error(json.error?.message || 'Permintaan gagal');
      err.code = json.error?.code || 'API_ERROR';
      throw err;
    }
    return json.data;
  }
};
