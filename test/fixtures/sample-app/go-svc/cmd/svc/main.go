package main

import (
	"fmt"

	"example.com/svc/internal/store"
	"github.com/stripe/stripe-go/v76"
)

func main() {
	fmt.Println(store.Name, stripe.APIVersion)
}
