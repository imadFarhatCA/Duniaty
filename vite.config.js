import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	// lvh.me points to this computer. It lets Whish's test payment page send
	// you back to the local dev server (Whish refuses "localhost" addresses).
	server: { allowedHosts: ['lvh.me'] }
});
