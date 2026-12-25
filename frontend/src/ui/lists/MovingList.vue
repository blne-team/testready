<template>
  <!-- A panel's list whose rows show how they join, leave and change places. -->
  <TransitionGroup tag="ul" class="relative divide-y" enter-active-class="transition duration-200 ease-out-strong" enter-from-class="opacity-0"
    leave-active-class="absolute w-full transition duration-150" leave-to-class="opacity-0" move-class="transition duration-200 ease-out-strong"><slot /></TransitionGroup>
</template>
