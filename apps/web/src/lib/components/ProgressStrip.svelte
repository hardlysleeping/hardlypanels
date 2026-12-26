<script lang="ts">
	interface Props {
		label?: string;
		thin?: boolean;
		class?: string;
	}

	let { label = 'Working', thin = false, class: className = '' }: Props = $props();
</script>

<div
	class="progress-track {thin ? 'progress-thin' : ''} {className}"
	role="progressbar"
	aria-label={label}
	aria-valuetext={label}
	aria-busy="true"
>
	<div class="progress-bar"></div>
</div>
