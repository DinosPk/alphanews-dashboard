/** fetch για τα στοιχεία της σελίδας. Αν έληξε η σύνδεση, ανανεώνει ώστε να ζητηθεί ο κωδικός. */
export async function gateFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    window.location.reload();
    return new Promise<Response>(() => {}); // η σελίδα φεύγει, μη δώσεις το σφάλμα ως στοιχεία
  }
  return res;
}
