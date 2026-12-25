<script lang="ts">
	interface Props {
		label?: string;
		thin?: boolean;
	}

	let { label = 'Working', thin = false }: Props = $props();
</script>

<div
	class="progress-track {thin ? 'progress-thin' : ''}"
	role="progressbar"
	aria-label={label}
	aria-valuetext={label}
	aria-busy="true"
>
	<div class="progress-bar"></div>
</div>
